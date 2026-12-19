using System.Text.Json;

record SongRef(string Id,string Title,string Artist,string Album);
record MusicBackup(int Version,Sound Sound,ListDoc[] Lists,string[] Likes,string[] History,SongRef[] Songs,Dictionary<string,byte[]> Photos);
partial class Catalog{
    public MusicBackup Backup(){
        lock(this){
            var lists=Lists;
            var likes=Liked;
            var history=History;
            var ids=likes.Concat(history).Concat(lists.SelectMany(l=>l.Rows).Select(r=>r.TrackId)).ToHashSet();
            var songs=All().Select(m=>m.Track).Where(t=>ids.Contains(t.Id)).Select(t=>new SongRef(t.Id,t.Title,t.Artist,t.Album)).ToArray();
            var photos=new Dictionary<string,byte[]>();
            using var c=Connect();
            using var r=Sql(c,"select k,v from state where k glob 'portrait:*' and v!='null'").ExecuteReader();
            while(r.Read())photos.Add(r.GetString(0)[9..],JsonSerializer.Deserialize<byte[]>(r.GetString(1))!);
            return new(1,Get("sound",Sound.Default),lists,likes,history,songs,photos);
        }
    }
    public void RestoreBackup(MusicBackup b){
        if(b.Version!=1||b.Sound.Bands.Length!=10||b.Sound.Bands.Any(x=>Math.Abs((long)x)>12)||
           b.Sound.Trim is <-12 or >6||b.Sound.Sensitivity is <0 or >200||
           b.Sound.Memory is {} mem&&(mem.Bands.Length!=10||mem.Bands.Any(x=>x is <-12 or >12)||mem.Trim is <-12 or >6))
            throw new Bad("Unsupported backup.");
        FormatFor(b.Sound.Quality);
        lock(this){
            if(Scanning)throw new Bad("Finish scanning before restoring.");
            var tracks=All().Select(m=>m.Track).ToArray();
            var index=tracks.ToLookup(t=>(t.Title,t.Artist,t.Album));
            var map=b.Songs.ToDictionary(s=>s.Id,s=>{
                var matches=index[(s.Title,s.Artist,s.Album)].ToArray();
                return matches.Length==1?matches[0].Id:matches.FirstOrDefault(t=>t.Id==s.Id)?.Id;
            });
            string RestoreId(string id)=>map.GetValueOrDefault(id)??id;
            var lists=b.Lists.Select(l=>l with{Rows=l.Rows.Select(r=>{
                var id=r.TrackId==null?null:map.GetValueOrDefault(r.TrackId);
                return r with{TrackId=id,Status=id==null?"Missing":r.Status,Reason=id==null?"Match local file after restore":r.Reason,Candidates=[]};
            }).ToArray()}).ToArray();
            using var c=Connect();
            Sql(c,"BEGIN IMMEDIATE").ExecuteNonQuery();
            try{
                void Write(string key,object value)=>Sql(c,"insert or replace into state values(@p0,@p1)",key,JsonSerializer.Serialize(value,Json)).ExecuteNonQuery();
                Write("sound",b.Sound);Write("lists",lists);
                Write("likes",b.Likes.Select(RestoreId).Distinct().ToArray());
                Write("history",b.History.Select(RestoreId).Distinct().ToArray());
                Sql(c,"delete from state where k glob 'portrait:*'").ExecuteNonQuery();
                foreach(var photo in b.Photos)Write("portrait:"+photo.Key,photo.Value);
                Sql(c,"delete from lookup where kind in ('playlist','row')").ExecuteNonQuery();
                foreach(var list in lists){
                    Sql(c,"insert into lookup values(@p0,'playlist',@p1)",list.Id,list.Name+" "+list.Folder+" "+list.Description).ExecuteNonQuery();
                    foreach(var r in list.Rows)Sql(c,"insert into lookup values(@p0,'row',@p1)",r.Id,$"{r.Title} {r.Artist} {r.Album}").ExecuteNonQuery();
                }
                Sql(c,"COMMIT").ExecuteNonQuery();
            }catch{Sql(c,"ROLLBACK").ExecuteNonQuery();throw;}
        }
    }
}
