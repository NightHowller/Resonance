using System.Text.Json;

// Only these controls cross the persistence/export boundary. Neither a path nor
// an audio payload belongs to a recipe.
record RemixGrid(double Bpm,double Offset,double Confidence){
    public bool Valid()=>Bpm is >=30 and <=320 && Offset is >=-10 and <=10 && Confidence is >=0 and <=1;
}
record RemixSlot(string Sound,double Gain,bool Mute,bool Solo);
record RemixMix(RemixSlot[] Slots,string Preset){
    public bool Valid()=>Preset is "Manual" or "Subtle" or "Club" or "Glitch"
        && Slots is {Length:4} && Slots.All(s=>s is {Gain:>=0 and <=1})
        && Slots[0].Sound is "" or "tick" or "break"
        && Slots[1].Sound is "" or "sub" or "pulse"
        && Slots[2].Sound is "" or "air" or "haze"
        && Slots[3].Sound is "" or "echo" or "slice";
}
record RemixMove(double At,RemixMix Mix);
record RemixRecipe(int Version,string TrackId,RemixGrid Grid,RemixMix Mix,RemixMove[] Moves){
    public void Validate(string id){
        if(Version!=1||TrackId!=id||Grid?.Valid()!=true||Mix?.Valid()!=true||Moves is not {Length:<=256}
            ||Moves.Any(m=>m is not {At:>=0 and <=601}||m.Mix?.Valid()!=true))
            throw new Bad("Invalid remix recipe.");
    }
}
record RemixAnalysis(double Bpm,double Offset,double Confidence,double[] Energy,double Rms,Dictionary<string,RemixMix> Suggestions){
    public void Validate(){
        if(!new RemixGrid(Bpm,Offset,Confidence).Valid()||Rms is not (>=0 and <=4)
            ||Energy is not {Length:>0 and <=601}||Energy.Any(x=>x is not (>=0 and <=1))
            ||Suggestions is not {Count:3}||Suggestions.Any(s=>s.Key is not ("Subtle" or "Club" or "Glitch")
                ||s.Value?.Preset!=s.Key||!s.Value.Valid()))
            throw new Bad("Invalid remix analysis.");
    }
}

partial class Catalog{
    // Scan may keep the same ID on replacement. Use the metadata checked by
    // Open and compare it again on save in case of a rescan during a session.
    public (string Fingerprint,long Size) RemixSource(string id){
        if(id=="demo-v1")return (id,0);
        var media=All(id).SingleOrDefault();
        if(media==null||media.Track.VideoId!=null||media.Path.StartsWith(GlobalDir+@"\",StringComparison.OrdinalIgnoreCase))
            throw new Bad("Remix needs a local recording you can process. Try the demo instead.",403);
        using var file=Open(media);
        return ($"{id}-{media.Size}-{media.Stamp}",media.Size);
    }
    public void CheckRemixSource(string id,string fingerprint){
        if(RemixSource(id).Fingerprint!=fingerprint)
            throw new Bad("This recording changed. Reopen Remix Room.",409);
    }
    public void CacheAnalysis(string fingerprint,RemixAnalysis analysis){
        analysis.Validate();
        using var c=Connect();
        using var transaction=c.BeginTransaction();
        var cmd=Sql(c,"""
            insert or replace into state values(@p0,@p1);
            delete from state where rowid in (
                select rowid from state where k glob 'remix:analysis:*'
                order by rowid desc limit -1 offset 64
            );
            ""","remix:analysis:"+fingerprint,JsonSerializer.Serialize(analysis,Json));
        cmd.Transaction=transaction;
        cmd.ExecuteNonQuery();
        transaction.Commit();
    }
}

partial class Desk{
    void RemixRoutes(WebApplication app){
        var routes=app.MapGroup("/api/remix/{id}");
        routes.MapGet("",(string id)=>{
            var (fingerprint,size)=library.RemixSource(id);
            return new {fingerprint,size,
                analysis=library.Get<RemixAnalysis?>("remix:analysis:"+fingerprint,null),
                recipe=library.Get<RemixRecipe?>("remix:recipe:"+fingerprint,null)};
        });
        routes.MapPost("/analysis",(string id,string fingerprint,RemixAnalysis analysis)=>{
            library.CheckRemixSource(id,fingerprint);
            library.CacheAnalysis(fingerprint,analysis);
            return new{saved=true};
        });
        routes.MapPost("/recipe",(string id,string fingerprint,RemixRecipe recipe)=>{
            library.CheckRemixSource(id,fingerprint);
            recipe.Validate(id);
            library.Set("remix:recipe:"+fingerprint,recipe);
            return new{saved=true};
        });
        routes.MapPost("/export",async(string id,string fingerprint,RemixRecipe recipe)=>{
            library.CheckRemixSource(id,fingerprint);
            recipe.Validate(id);
            var path=await Dialog(ChooseRecipeFile);
            if(path!=null)WriteRecipe(path,recipe);
            return new{saved=path!=null};
        });
    }
    string? ChooseRecipeFile(){
#if SMOKE
        return Path.Combine(Test,"remix-"+Catalog.Id()+".json");
#else
        using var dlg=new SaveFileDialog{Title="Export recipe to a new file",Filter="Remix recipe|*.json",
            DefaultExt="json",FileName="Resonance Remix.json",OverwritePrompt=false,RestoreDirectory=true};
        return dlg.ShowDialog(this)==DialogResult.OK?dlg.FileName:null;
#endif
    }
    static void WriteRecipe(string path,RemixRecipe recipe){
        if(!Path.GetExtension(path).Equals(".json",StringComparison.OrdinalIgnoreCase)
            ||Path.GetFileName(path).Contains(':')||File.Exists(path))
            throw new Bad("Choose a new .json file for the recipe.");
        // CreateNew also protects existing files reached via links or a racing write.
        using var stream=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None);
        JsonSerializer.Serialize(stream,recipe,JsonSerializerOptions.Web);
    }
}
