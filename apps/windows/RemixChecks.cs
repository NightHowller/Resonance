#if SMOKE
using System.Net;
using System.Text.Json;

partial class Desk{
    async Task RemixStorageChecks(){
        using var client=new HttpClient{BaseAddress=new Uri(origin)};
        client.DefaultRequestHeaders.Add("X-Resonance",secret);
        Check((await client.GetAsync("/api/remix/testMusic01")).StatusCode==HttpStatusCode.Forbidden,
            "remix rejects stream IDs");
        var media=library.All().Single(m=>m.Track.Title=="Tone 11");
        var id=media.Track.Id;
        var route="/api/remix/"+id;
        var source=await client.GetFromJsonAsync<JsonElement>(route);
        Check(source.GetProperty("size").GetInt64()==media.Size,"remix reports local bytes before decode");
        var query="?fingerprint="+source.GetProperty("fingerprint").GetString();
        var mix=new RemixMix([new("tick",.5,false,false),new("",.5,false,false),
            new("air",.2,false,false),new("",0,false,false)],"Subtle");
        var analysis=new RemixAnalysis(120,.01,.9,[.7,.1],.2,
            new[]{"Subtle","Club","Glitch"}.ToDictionary(p=>p,p=>mix with{Preset=p}));
        var recipe=new RemixRecipe(1,id,new(120,.01,.9),mix,[new(.51,mix)]);
        Check((await client.PostAsJsonAsync(route+"/recipe"+query+"old",recipe)).StatusCode==HttpStatusCode.Conflict,
            "remix rejects stale saves");
        Check((await client.PostAsJsonAsync(route+"/recipe"+query,recipe with{Mix=mix with{Slots=[]}})).StatusCode==HttpStatusCode.BadRequest,
            "remix rejects invalid controls");
        (await client.PostAsJsonAsync(route+"/analysis"+query,analysis)).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync(route+"/recipe"+query,recipe)).EnsureSuccessStatusCode();
        var saved=await client.GetFromJsonAsync<JsonElement>(route);
        Check(saved.GetProperty("analysis").GetProperty("suggestions").GetProperty("Club").GetProperty("preset").GetString()=="Club"
            &&saved.GetProperty("recipe").GetProperty("moves")[0].GetProperty("at").GetDouble()==.51,
            "remix suggestions and performance round trip");
        var before=Directory.GetFiles(Test,"remix-*.json");
        (await client.PostAsJsonAsync(route+"/export"+query,recipe)).EnsureSuccessStatusCode();
        var path=Directory.GetFiles(Test,"remix-*.json").Except(before).Single();
        Check(File.ReadAllText(path)==JsonSerializer.Serialize(recipe,JsonSerializerOptions.Web),"recipe-only JSON export");
        await Reject(()=>{WriteRecipe(path,recipe);return Task.CompletedTask;},"recipe export refuses an existing file");
        await Reject(()=>{WriteRecipe(media.Path,recipe);return Task.CompletedTask;},"recipe export refuses audio");

        var scratch=new Catalog(Path.Combine(Test,"remix-storage"));
        var music=Directory.CreateDirectory(Path.Combine(scratch.Data,"local")).FullName;
        var copy=Path.Combine(music,"copy.wav");
        File.Copy(media.Path,copy);
        scratch.Scan(music);
        var copyId=scratch.All().Single().Track.Id;
        var key=scratch.RemixSource(copyId).Fingerprint;
        File.SetLastWriteTimeUtc(copy,File.GetLastWriteTimeUtc(copy).AddMinutes(-1));
        scratch.Scan(null);
        Check(scratch.RemixSource(copyId).Fingerprint!=key,"rescan invalidates replaced audio at same ID");
        Directory.CreateDirectory(scratch.GlobalDir);
        File.Copy(copy,Path.Combine(scratch.GlobalDir,"download.wav"));
        scratch.Scan(scratch.GlobalDir);
        var global=scratch.All().Single(m=>m.Root==scratch.GlobalDir);
        await Reject(()=>{scratch.RemixSource(global.Track.Id);return Task.CompletedTask;},"remix excludes Global downloads");
        scratch.Set("remix:recipe:0",recipe);
        for(int i=0;i<65;i++)scratch.CacheAnalysis(i.ToString(),analysis);
        Check(scratch.Get<RemixAnalysis?>("remix:analysis:0",null)==null
            &&scratch.Get<RemixAnalysis?>("remix:analysis:1",null)!=null
            &&scratch.Get<RemixRecipe?>("remix:recipe:0",null)!=null,"analysis cache caps at 64, recipes retained");
    }
}
#endif
