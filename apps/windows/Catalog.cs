using Microsoft.Data.Sqlite;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

record Track(string Id,string Title,string Artist,string Album,string AlbumArtist,int Ms,long Added,
    string Format,int Hz,int Bits,string? Isrc,uint Number,bool Art,bool Ready=true,string? VideoId=null,int Kbps=0,string? Thumb=null);
record Media(Track Track,string Root,string Path,long Size,long Stamp);
record Entry(string Id,string TrackId,Track? Online=null);
record Player(Entry[] Queue,int Index,double Seconds,double Volume,bool Muted,bool Shuffle,string Repeat,int Width=244);
record Hit(string Id,string Kind);
class Bad(string message,int status=400): Exception(message) {public int Status=>status;}

partial class Catalog
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    readonly string db;
    public readonly string Data;
    public Catalog(string home){
        Directory.CreateDirectory(home);
        Data=home;
        db=new SqliteConnectionStringBuilder{DataSource=Path.Combine(home,"resonance.db")}.ToString();
        using var c=Connect();
        var version=Convert.ToInt32(Sql(c,"pragma user_version").ExecuteScalar());
        if(version>1)throw new Bad("Update Resonance to read this library.");
        if(version==1)return;
        Sql(c,"""
          PRAGMA journal_mode=WAL;
          BEGIN;
          CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY,v TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,path TEXT UNIQUE COLLATE NOCASE,root TEXT,data TEXT);
          CREATE VIRTUAL TABLE IF NOT EXISTS lookup USING fts5(id UNINDEXED,kind UNINDEXED,name,tokenize='unicode61 remove_diacritics 2');
          PRAGMA user_version=1;
          COMMIT;
        """).ExecuteNonQuery();
    }
    SqliteConnection Connect(){var c=new SqliteConnection(db);c.Open();return c;}
    static SqliteCommand Sql(SqliteConnection c,string s,params object[] args){
        var cmd=c.CreateCommand(); cmd.CommandText=s;
        for(int i=0;i<args.Length;i++)cmd.Parameters.AddWithValue("@p"+i,args[i]);
        return cmd;
    }
    public T Get<T>(string key,T fallback){
        using var c=Connect();
        var v=Sql(c,"select v from state where k=@p0",key).ExecuteScalar() as string;
        return v==null?fallback:JsonSerializer.Deserialize<T>(v,Json)!;
    }
    public void Set<T>(string key,T v){
        using var c=Connect();
        Sql(c,"insert or replace into state values(@p0,@p1)",key,JsonSerializer.Serialize(v,Json)).ExecuteNonQuery();
    }
    public static string Id()=>Guid.NewGuid().ToString("N");
    static readonly Dictionary<string,string> Types=new(StringComparer.OrdinalIgnoreCase){
        [".mp3"]="audio/mpeg",[".flac"]="audio/flac",[".wav"]="audio/wav",
        [".ogg"]="audio/ogg",[".opus"]="audio/ogg; codecs=opus",[".m4a"]="audio/mp4",[".webm"]="audio/webm"};
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern uint GetFinalPathNameByHandle(SafeFileHandle file,StringBuilder path,uint length,uint flags);
    static FileStream Checked(string root,string path){
        var f=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read);
        try{
            var buf=new StringBuilder(32768);
            var n=GetFinalPathNameByHandle(f.SafeFileHandle,buf,32768,0);
            if(n==0||n>=32768||!buf.ToString().Equals(@"\\?\"+path,StringComparison.OrdinalIgnoreCase)
                ||!path.StartsWith(Path.TrimEndingDirectorySeparator(root)+@"\",StringComparison.OrdinalIgnoreCase))
                throw new Bad("File outside library",403);
            return f;
        }catch{ f.Dispose();throw; }
    }
    public volatile bool Scanning;
    public volatile int Count;
    public volatile int Rejected;
    public string[] Roots=>Get("roots",Array.Empty<string>());
    public void Scan(string? folder){
        lock(this){if(Scanning)throw new Bad("Scan in progress",409);Scanning=true;}
        try{
            Count=Rejected=0;
            var roots=Roots;
            if(folder!=null){
                var root=Path.GetFullPath(folder);
                if(root.StartsWith(@"\\")||root.Length<=3||!Directory.Exists(root)||new DirectoryInfo(root).Attributes.HasFlag(FileAttributes.ReparsePoint))
                    throw new Bad("Choose a local music folder.");
                roots=roots.Append(root).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
                Set("roots",roots);
            }
            var existing=All().ToDictionary(m=>m.Path,StringComparer.OrdinalIgnoreCase);
            var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var changes=new List<Media>();
            foreach(var root in roots){
                if(!Directory.Exists(root))continue;
                var opts=new EnumerationOptions{RecurseSubdirectories=true,IgnoreInaccessible=true,AttributesToSkip=FileAttributes.ReparsePoint|FileAttributes.System|FileAttributes.Hidden};
                foreach(var path in Directory.EnumerateFiles(root,"*",opts)){
                    if(!Types.ContainsKey(Path.GetExtension(path))||seen.Contains(path))continue;
                    try{
                        using var f=Checked(root,path);
                        var stamp=File.GetLastWriteTimeUtc(path).Ticks;
                        existing.TryGetValue(path,out var old);
                        if(old!=null&&old.Size==f.Length&&old.Stamp==stamp){
                            var current=Decorate(path,old.Track with{Ready=true});
                            if(current!=old.Track)changes.Add(old with{Track=current});
                        }else{
                            using var tags=TagLib.File.Create(path);
                            var t=tags.Tag;var p=tags.Properties;
                            if(p.AudioSampleRate<=0||p.Duration.TotalMilliseconds<1)throw new InvalidDataException();
                            var artist=t.FirstPerformer??"Unknown artist";
                            var track=Decorate(path,new Track(old?.Track.Id??Id(),t.Title??Path.GetFileNameWithoutExtension(path),artist,t.Album??"Unknown album",
                                t.FirstAlbumArtist??artist,checked((int)p.Duration.TotalMilliseconds),DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                                p.Codecs.OfType<TagLib.IAudioCodec>().FirstOrDefault()?.Description??"",p.AudioSampleRate,p.BitsPerSample,
                                t.ISRC,t.Track,t.Pictures.Any(Usable)));
                            changes.Add(new(track,root,path,f.Length,stamp));
                        }
                        seen.Add(path);Count++;
                    } catch(Exception){Rejected++;}
                }
            }
            using var c=Connect();
            Sql(c,"BEGIN IMMEDIATE").ExecuteNonQuery();
            foreach(var m in existing.Values.Where(x=>x.Track.Ready&&!seen.Contains(x.Path)))
                changes.Add(m with{Track=m.Track with{Ready=false}});
            foreach(var m in changes){
                var t=m.Track;
                if(existing.TryGetValue(m.Path,out var old))
                    Sql(c,"delete from lookup where id=@p0",old.Track.Id).ExecuteNonQuery();
                Sql(c,"insert or replace into media values(@p0,@p1,@p2,@p3)",t.Id,m.Path,m.Root,JsonSerializer.Serialize(m,Json)).ExecuteNonQuery();
                Sql(c,"insert into lookup values(@p0,'track',@p1)",t.Id,$"{t.Title} {t.Artist} {t.Album}").ExecuteNonQuery();
            }
            Sql(c,"COMMIT").ExecuteNonQuery();
        }finally{Scanning=false;}
    }
    static bool Usable(TagLib.IPicture p)=>p.Data.Count is >0 and <12000000 && p.MimeType is "image/jpeg" or "image/png" or "image/webp";
    public List<Media> All(string? id=null){
        using var c=Connect();using var r=(id==null?Sql(c,"select data from media order by rowid desc"):Sql(c,"select data from media where id=@p0",id)).ExecuteReader();
        var list=new List<Media>();
        while(r.Read())list.Add(JsonSerializer.Deserialize<Media>(r.GetString(0),Json)!);
        return list;
    }
    static bool OneTypo(string a,string b){
        if(Math.Abs(a.Length-b.Length)>1)return false;
        if(a.Length>b.Length)return OneTypo(b,a);
        int i=0;
        while(i<a.Length&&a[i]==b[i])i++;
        if(i==a.Length)return true;
        if(a.Length<b.Length)return a.AsSpan(i).SequenceEqual(b.AsSpan(i+1));
        return a.AsSpan(i+1).SequenceEqual(b.AsSpan(i+1))||
            (i+1<a.Length&&a[i]==b[i+1]&&a[i+1]==b[i]&&a.AsSpan(i+2).SequenceEqual(b.AsSpan(i+2)));
    }
    public Hit[] Search(string q,int offset,int limit){
        var tokens=Regex.Matches(q,@"[\p{L}\p{N}]+").Select(m=>"\""+m.Value+"\"*");
        var expr=string.Join(" ",tokens);
        if(expr=="")return [];
        using var c=Connect();
        var parts=Norm(q).Split(' ');
        if(parts.Length<=10&&parts.Any(t=>t.Length>=4)&&Sql(c,"select 1 from lookup where lookup match @p0 limit 1",expr).ExecuteScalar()==null){
            Sql(c,"create virtual table if not exists temp.terms using fts5vocab(main,lookup,row)").ExecuteNonQuery();
            var alternatives=new List<string>();
            foreach(var word in parts){
                var options=new List<string>{"\""+word+"\"*"};
                if(word.Length>=4){
                    using var terms=Sql(c,"select term from temp.terms where length(term) between @p0 and @p1",word.Length-1,word.Length+1).ExecuteReader();
                    while(terms.Read()&&options.Count<16){
                        var term=terms.GetString(0);
                        if(term!=word&&OneTypo(word,term))options.Add("\""+term+"\"");
                    }
                }
                alternatives.Add("("+string.Join(" OR ",options)+")");
            }
            expr=string.Join(" AND ",alternatives);
        }
        using var r=Sql(c,"select id,kind from lookup where lookup match @p0 order by rank,id limit @p1 offset @p2",expr,limit,offset).ExecuteReader();
        var hits=new List<Hit>();while(r.Read())hits.Add(new Hit(r.GetString(0),r.GetString(1)));return hits.ToArray();
    }
    public FileStream Open(Media m){
        if(!m.Track.Ready||!Roots.Contains(m.Root))throw new Bad("Track unavailable",404);
        var f=Checked(m.Root,m.Path);
        if(f.Length!=m.Size||File.GetLastWriteTimeUtc(m.Path).Ticks!=m.Stamp){f.Dispose();throw new Bad("Recording changed. Rescan your library.",409);}
        return f;
    }
    public IResult Stream(string id,bool cover){
        var m=All(id).SingleOrDefault()??throw new Bad("Unknown track",404);
        var f=Open(m);
        if(!cover)return Results.File(f,Types[Path.GetExtension(m.Path)],enableRangeProcessing:true);
        using(f){
            if(Video(m.Path) is string video&&Get<Extras?>("extra:"+video,null)?.CoverType is string type&&File.Exists(Cover(video)))
                return Results.Bytes(File.ReadAllBytes(Cover(video)),type);
            using var tags=TagLib.File.Create(m.Path);
            var p=tags.Tag.Pictures.FirstOrDefault(Usable)??throw new Bad("No artwork",404);
            return Results.Bytes(p.Data.Data,p.MimeType);
        }
    }
    public Player Playback=>Get("player",new Player([],-1,0,.65,false,false,"off"));
    public static void ValidatePlayer(Player p){
        if(p.Queue.Length>100000||p.Queue.Any(x=>!Guid.TryParse(x.Id,out _)||!(x.Online==null?Guid.TryParseExact(x.TrackId,"N",out _):ValidVideo(x.TrackId)&&x.Online.Id==x.TrackId&&x.Online.VideoId==x.TrackId))||p.Queue.Select(x=>x.Id).Distinct().Count()!=p.Queue.Length
          ||p.Width is <196 or >370||p.Index< (p.Queue.Length==0?-1:0)||p.Index>=p.Queue.Length||p.Volume is <0 or >1||p.Seconds is <0 or >2147484||p.Repeat is not ("off" or "one" or "all"))throw new Bad("Invalid playback state");
    }
    public void Save(Player p){
        ValidatePlayer(p);
        Set("player",p);
    }
}

