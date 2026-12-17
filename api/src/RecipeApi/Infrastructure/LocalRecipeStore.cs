using System.Text.Json;
using RecipeApi.Models;

namespace RecipeApi.Infrastructure;

public sealed class LocalRecipeStore(RecipesRootResolver resolver, ILogger<LocalRecipeStore> logger) : IRecipeStore
{
    private static readonly Dictionary<string, string> MimeToExt = new()
    {
        ["image/jpeg"] = ".jpg",
        ["image/png"] = ".png",
        ["image/webp"] = ".webp",
    };

    private static readonly string[] KnownImageExts = [".jpg", ".jpeg", ".png", ".webp"];

    private string Root => resolver.Root;

    private string RecipeDir(Guid id) => Path.Combine(Root, id.ToString());
    private string InfoPath(Guid id) => Path.Combine(RecipeDir(id), "recipe.info");
    private string JsonPath(Guid id) => Path.Combine(RecipeDir(id), "recipe.json");
    private string OriginalDir(Guid id) => Path.Combine(RecipeDir(id), "original");
    private string HeroPath(Guid id) => Path.Combine(RecipeDir(id), "hero.webp");


    public async Task<RecipeInfo?> ReadInfoAsync(Guid recipeId, CancellationToken ct = default)
    {
        var path = InfoPath(recipeId);
        if (!File.Exists(path)) return null;
        var json = await File.ReadAllTextAsync(path, ct);
        return JsonSerializer.Deserialize<RecipeInfo>(json, JsonDefaults.CamelCase);
    }

    public async Task WriteInfoAsync(RecipeInfo info, CancellationToken ct = default)
    {
        var dir = RecipeDir(info.Id);
        Directory.CreateDirectory(dir);
        var json = JsonSerializer.Serialize(info, JsonDefaults.CamelCase);
        await File.WriteAllTextAsync(InfoPath(info.Id), json, ct);
        logger.LogDebug("Wrote recipe.info for {RecipeId}", info.Id);
    }

    public Task<bool> InfoExistsAsync(Guid recipeId, CancellationToken ct = default)
        => Task.FromResult(File.Exists(InfoPath(recipeId)));


    public async Task<string?> ReadRecipeJsonAsync(Guid recipeId, CancellationToken ct = default)
    {
        var path = JsonPath(recipeId);
        if (!File.Exists(path)) return null;
        return await File.ReadAllTextAsync(path, ct);
    }

    public async Task WriteRecipeJsonAsync(Guid recipeId, string json, CancellationToken ct = default)
    {
        var dir = RecipeDir(recipeId);
        Directory.CreateDirectory(dir);
        await File.WriteAllTextAsync(JsonPath(recipeId), json, ct);
    }

    public Task<bool> RecipeJsonExistsAsync(Guid recipeId, CancellationToken ct = default)
        => Task.FromResult(File.Exists(JsonPath(recipeId)));


    public async Task SaveOriginalImageAsync(Guid recipeId, int index, string contentType, Stream source, CancellationToken ct = default)
    {
        var ext = MimeToExt.GetValueOrDefault(contentType.ToLowerInvariant(), ".jpg");
        var dir = OriginalDir(recipeId);
        Directory.CreateDirectory(dir);
        var path = Path.Combine(dir, $"{index}{ext}");
        await using var dest = File.Create(path);
        await source.CopyToAsync(dest, ct);
        await dest.FlushAsync(ct);
        logger.LogInformation("Saved original image {Index} for recipe {RecipeId}", index, recipeId);
    }

    public Task<(Stream Stream, string ContentType)?> ReadOriginalImageAsync(Guid recipeId, int index, CancellationToken ct = default)
    {
        var dir = OriginalDir(recipeId);
        foreach (var (mime, ext) in MimeToExt)
        {
            var path = Path.Combine(dir, $"{index}{ext}");
            if (File.Exists(path))
                return Task.FromResult<(Stream, string)?>((File.OpenRead(path), mime));
        }
        return Task.FromResult<(Stream, string)?>(null);
    }

    public async Task SaveHeroImageAsync(Guid recipeId, Stream source, CancellationToken ct = default)
    {
        var dir = RecipeDir(recipeId);
        Directory.CreateDirectory(dir);
        var pending = Path.Combine(dir, $".hero-{Guid.NewGuid():N}.tmp");
        try
        {
            await using (var dest = File.Create(pending))
            {
                await source.CopyToAsync(dest, ct);
                dest.Flush(flushToDisk: true);
            }
            File.Move(pending, HeroPath(recipeId), overwrite: true);
        }
        finally { File.Delete(pending); }
        logger.LogInformation("Saved hero image for recipe {RecipeId}", recipeId);
    }

    public async Task SaveHeroMasterAsync(Guid recipeId, string contentType, Stream source, CancellationToken ct = default)
    {
        var dir = OriginalDir(recipeId);
        Directory.CreateDirectory(dir);
        var pending = Path.Combine(dir, $".hero-master-{Guid.NewGuid():N}.tmp");
        try
        {
            await using (var dest = File.Create(pending))
            {
                await source.CopyToAsync(dest, ct);
                dest.Flush(flushToDisk: true);
            }
            foreach (var stale in Directory.GetFiles(dir, "hero-master.*")) File.Delete(stale);
            File.Move(pending, Path.Combine(dir, "hero-master" + MimeToExt.GetValueOrDefault(contentType.ToLowerInvariant(), ".jpg")), overwrite: true);
        }
        finally { File.Delete(pending); }
        logger.LogInformation("Kept the generated hero master for recipe {RecipeId}", recipeId);
    }

    public Task<(Stream Stream, string ContentType)?> ReadHeroImageAsync(Guid recipeId, CancellationToken ct = default)
    {
        var path = HeroPath(recipeId);
        if (!File.Exists(path))
            return Task.FromResult<(Stream, string)?>(null);
        return Task.FromResult<(Stream, string)?>((File.OpenRead(path), "image/webp"));
    }

    public Task<bool> HasHeroImageAsync(Guid recipeId, CancellationToken ct = default)
        => Task.FromResult(File.Exists(HeroPath(recipeId)));

    public Task<bool> HasOriginalImagesAsync(Guid recipeId, CancellationToken ct = default)
    {
        var dir = OriginalDir(recipeId);
        var exists = Directory.Exists(dir) &&
                     Directory.GetFiles(dir).Any(f =>
                         int.TryParse(Path.GetFileNameWithoutExtension(f), out _)
                         && KnownImageExts.Contains(Path.GetExtension(f).ToLowerInvariant()));
        return Task.FromResult(exists);
    }

    public async Task SaveSourcePdfAsync(Guid recipeId, Stream source, CancellationToken ct = default)
    {
        var dir = OriginalDir(recipeId);
        Directory.CreateDirectory(dir);
        await using var destination = File.Create(Path.Combine(dir, "source.pdf"));
        await source.CopyToAsync(destination, ct);
    }

    public Task<Stream?> ReadSourcePdfAsync(Guid recipeId, CancellationToken ct = default)
    {
        var path = Path.Combine(OriginalDir(recipeId), "source.pdf");
        return Task.FromResult<Stream?>(File.Exists(path) ? File.OpenRead(path) : null);
    }

    public async Task ReplacePdfPagesAsync(Guid recipeId, IReadOnlyList<byte[]> pages, CancellationToken ct = default)
    {
        var original = OriginalDir(recipeId);
        if (!File.Exists(Path.Combine(original, "source.pdf")))
            throw new InvalidOperationException("PDF source is missing.");
        var attempt = Path.Combine(RecipeDir(recipeId), ".pdf-pages-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(attempt);
        try
        {
            for (var i = 0; i < pages.Count; i++)
                await File.WriteAllBytesAsync(Path.Combine(attempt, i + ".png"), pages[i], ct);
            ct.ThrowIfCancellationRequested();
            foreach (var path in Directory.GetFiles(original))
                if (int.TryParse(Path.GetFileNameWithoutExtension(path), out _)
                    && KnownImageExts.Contains(Path.GetExtension(path).ToLowerInvariant()))
                    File.Delete(path);
            for (var i = 0; i < pages.Count; i++)
                File.Move(Path.Combine(attempt, i + ".png"), Path.Combine(original, i + ".png"), overwrite: true);
        }
        finally { Directory.Delete(attempt, recursive: true); }
    }


    public Task DeleteAsync(Guid recipeId, CancellationToken ct = default)
    {
        var existed = DeleteDirectory(Root, recipeId);
        if (existed) logger.LogInformation("Deleted files for recipe {RecipeId}", recipeId);
        else logger.LogWarning("Delete requested for recipe {RecipeId} but directory does not exist", recipeId);
        return Task.CompletedTask;
    }

    internal static bool DeleteDirectory(string root, Guid recipeId)
    {
        var directory = Path.Combine(root, recipeId.ToString());
        var existed = Directory.Exists(directory);
        if (existed) Directory.Delete(directory, recursive: true);
        if (OperatingSystem.IsLinux() && Directory.Exists(root)) RecoveryDurability.Flush(root);
        return existed;
    }

    public Task<IReadOnlyList<Guid>> ListRecipeIdsAsync(CancellationToken ct = default)
    {
        if (!Directory.Exists(Root))
            return Task.FromResult<IReadOnlyList<Guid>>([]);

        var ids = Directory.GetDirectories(Root)
            .Select(d => Path.GetFileName(d))
            .Where(name => Guid.TryParse(name, out _))
            .Select(Guid.Parse)
            .ToList();

        return Task.FromResult<IReadOnlyList<Guid>>(ids);
    }
}
