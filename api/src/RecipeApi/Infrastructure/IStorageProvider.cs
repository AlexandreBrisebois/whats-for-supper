namespace RecipeApi.Infrastructure;

using System.Collections.Generic;
using System.Threading.Tasks;

public interface IStorageProvider
{
    Task SaveAsync(string partition, string key, string value);

    Task SaveAsync(string partition, string key, byte[] value);

    Task SaveAtomicallyAsync(string partition, string key, byte[] value) => SaveAsync(partition, key, value);

    Task DeleteAtomicallyAsync(string partition, string key) => throw new NotSupportedException("Atomic deletion is unavailable.");

    Task<byte[]?> LoadAsync(string partition, string key);

    Task<List<KeyValuePair<string, string>>> FindAsync(string partition, string key);

    List<string> List(string partition);
}
