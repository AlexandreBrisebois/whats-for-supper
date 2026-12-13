namespace RecipeApi.Infrastructure;

using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;

public class LocalStorageProvider(DataRootResolver dataRoot, RecipesRootResolver? recipes = null, WorkflowRootResolver? workflows = null) : IStorageProvider
{
    private string GetFullPath(string partition, string key)
    {
        return partition switch
        {
            "recipes" => Path.Combine(ResolveRecipesRoot(), key),
            "workflows" => Path.Combine(ResolveWorkflowsRoot(), key),
            _ => Path.Combine(dataRoot.Root, partition, key)
        };
    }

    private string ResolveRecipesRoot()
    {
        if (recipes is not null) return recipes.Root;
        using var config = new ConfigurationManager();
        return new RecipesRootResolver(dataRoot, config).Root;
    }

    private string ResolveWorkflowsRoot()
    {
        if (workflows is not null) return workflows.Root;
        using var config = new ConfigurationManager();
        return new WorkflowRootResolver(dataRoot, config).Root;
    }

    public async Task SaveAsync(string partition, string key, string value)
    {
        var filePath = GetFullPath(partition, key);
        var dir = Path.GetDirectoryName(filePath);
        if (!string.IsNullOrEmpty(dir))
        {
            Directory.CreateDirectory(dir);
        }
        await File.WriteAllTextAsync(filePath, value);
    }

    public async Task SaveAsync(string partition, string key, byte[] value)
    {
        var filePath = GetFullPath(partition, key);
        var dir = Path.GetDirectoryName(filePath);
        if (!string.IsNullOrEmpty(dir))
        {
            Directory.CreateDirectory(dir);
        }
        await File.WriteAllBytesAsync(filePath, value);
    }

    public async Task<byte[]?> LoadAsync(string partition, string key)
    {
        var filePath = GetFullPath(partition, key);
        if (File.Exists(filePath))
        {
            return await File.ReadAllBytesAsync(filePath);
        }
        return null;
    }

    public async Task SaveAtomicallyAsync(string partition, string key, byte[] value)
    {
        var path = GetFullPath(partition, key);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var pending = path + ".pending-" + Guid.NewGuid().ToString("N");
        await using (var stream = new FileStream(pending, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            await stream.WriteAsync(value);
            await stream.FlushAsync();
            stream.Flush(flushToDisk: true);
        }
        File.Move(pending, path, overwrite: true);
        if (OperatingSystem.IsLinux())
        {
            var root = Path.GetFullPath(GetFullPath(partition, ""));
            for (var directory = new DirectoryInfo(Path.GetDirectoryName(path)!); directory is not null; directory = directory.Parent)
            {
                RecoveryDurability.Flush(directory.FullName);
                if (directory.FullName == root) break;
            }
        }
    }

    public Task DeleteAtomicallyAsync(string partition, string key)
    {
        var path = GetFullPath(partition, key);
        if (File.Exists(path)) File.Delete(path);
        var directory = Path.GetDirectoryName(path)!;
        if (OperatingSystem.IsLinux() && Directory.Exists(directory)) RecoveryDurability.Flush(directory);
        return Task.CompletedTask;
    }

    public Task<List<KeyValuePair<string, string>>> FindAsync(string partition, string key)
    {
        throw new System.NotImplementedException();
    }

    public List<string> List(string partition)
    {
        var folderPath = GetFullPath(partition, "");
        if (Directory.Exists(folderPath))
        {
            return Directory.GetDirectories(folderPath)
                .Select(Path.GetFileName)
                .OfType<string>()
                .ToList();
        }
        return [];
    }
}
