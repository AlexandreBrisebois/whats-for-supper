using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;

namespace RecipeApi.Infrastructure;

public class SseConnectionManager
{
    private readonly ConcurrentDictionary<string, (HttpResponse Response, SemaphoreSlim Lock)> _connections = new();

    public string AddConnection(HttpResponse response)
    {
        var id = Guid.NewGuid().ToString();
        _connections[id] = (response, new SemaphoreSlim(1, 1));
        return id;
    }

    public void RemoveConnection(string id)
    {
        if (_connections.TryRemove(id, out var entry))
            entry.Lock.Dispose();
    }

    public Task BroadcastAsync(string eventType, object payload, string? excludeConnectionId = null)
    {
        var data = JsonSerializer.Serialize(payload);
        var message = $"event: {eventType}\ndata: {data}\n\n";
        var bytes = Encoding.UTF8.GetBytes(message);

        var deliveries = new List<Task>();
        foreach (var (id, entry) in _connections)
        {
            if (id == excludeConnectionId) continue;
            deliveries.Add(SendToConnectionAsync(id, entry, bytes));
        }

        return Task.WhenAll(deliveries);
    }

    private async Task SendToConnectionAsync(string id, (HttpResponse Response, SemaphoreSlim Lock) entry, byte[] bytes)
    {
        var acquired = false;
        try
        {
            await entry.Lock.WaitAsync();
            acquired = true;
            await entry.Response.Body.WriteAsync(bytes);
            await entry.Response.Body.FlushAsync();
        }
        catch
        {
            RemoveConnection(id);
        }
        finally
        {
            if (acquired)
            {
                try { entry.Lock.Release(); } catch (ObjectDisposedException) { }
            }
        }
    }

    public int ConnectionCount => _connections.Count;
}
