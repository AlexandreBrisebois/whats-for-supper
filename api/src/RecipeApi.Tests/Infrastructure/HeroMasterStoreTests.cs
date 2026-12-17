using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Infrastructure;

public sealed class HeroMasterStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "wfs-hero-master-" + Guid.NewGuid().ToString("N"));
    private readonly LocalRecipeStore _store;
    private readonly Guid _id = Guid.NewGuid();

    public HeroMasterStoreTests()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["DataRoot"] = _root }).Build();
        _store = new LocalRecipeStore(new RecipesRootResolver(new DataRootResolver(config), config), NullLogger<LocalRecipeStore>.Instance);
    }

    public void Dispose() => Directory.Delete(_root, true);

    [Fact]
    public async Task Master_IsKeptUntouchedBesideTheOriginalsAndReplacedOnRegeneration()
    {
        var png = new byte[] { 1, 2, 3 };
        var jpeg = new byte[] { 4, 5, 6, 7 };

        await _store.SaveHeroMasterAsync(_id, "image/png", new MemoryStream(png));
        Assert.Equal(png, await File.ReadAllBytesAsync(MasterPath("hero-master.png")));

        await _store.SaveHeroMasterAsync(_id, "image/jpeg", new MemoryStream(jpeg));
        Assert.Equal(jpeg, await File.ReadAllBytesAsync(MasterPath("hero-master.jpg")));
        Assert.Equal(["hero-master.jpg"], Directory.GetFiles(Path.GetDirectoryName(MasterPath("x"))!).Select(Path.GetFileName));
    }

    [Fact]
    public async Task Master_IsNotMistakenForARecipePhoto()
    {
        await _store.SaveHeroMasterAsync(_id, "image/png", new MemoryStream([1]));

        Assert.False(await _store.HasOriginalImagesAsync(_id));
        Assert.Null(await _store.ReadOriginalImageAsync(_id, 0));
    }

    private string MasterPath(string name) => Path.Combine(_root, "recipes", _id.ToString(), "original", name);
}
