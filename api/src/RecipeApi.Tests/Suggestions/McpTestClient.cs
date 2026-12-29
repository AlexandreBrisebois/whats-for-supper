using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace RecipeApi.Tests.Suggestions;

internal sealed class McpTestClient(HttpClient httpClient, string? agentId = "dietitian", bool includeAuth = true, string secret = "test-hearth-secret") : IDisposable
{
    private int _nextId = 1;
    private string? _sessionId;

    public void Dispose() => httpClient.Dispose();

    public async Task<HttpResponseMessage> PostRawAsync(object payload, string? overrideAgentId = null, bool omitAgentId = false)
    {
        var json = JsonSerializer.Serialize(payload);
        using var request = new HttpRequestMessage(HttpMethod.Post, "/mcp")
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json")
        };
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
        if (includeAuth)
        {
            request.Headers.Add("X-Hearth-Secret", secret);
        }
        if (!omitAgentId)
        {
            var effectiveAgent = overrideAgentId ?? agentId;
            if (effectiveAgent is not null)
            {
                request.Headers.Add("X-Agent-Id", effectiveAgent);
            }
        }
        if (_sessionId is not null)
        {
            request.Headers.Add("Mcp-Session-Id", _sessionId);
        }

        var response = await httpClient.SendAsync(request);
        if (response.Headers.TryGetValues("Mcp-Session-Id", out var sessionValues))
        {
            _sessionId = sessionValues.FirstOrDefault();
        }
        return response;
    }

    public async Task<JsonElement> InitializeAsync()
    {
        var response = await PostRawAsync(new
        {
            jsonrpc = "2.0",
            id = _nextId++,
            method = "initialize",
            @params = new
            {
                protocolVersion = "2025-03-26",
                capabilities = new { },
                clientInfo = new { name = "wfs-test-client", version = "1.0.0" }
            }
        });
        response.EnsureSuccessStatusCode();
        return await ParseRpcResponseAsync(response);
    }

    public async Task<JsonElement> ListToolsAsync()
    {
        var response = await PostRawAsync(new
        {
            jsonrpc = "2.0",
            id = _nextId++,
            method = "tools/list",
            @params = new { }
        });
        response.EnsureSuccessStatusCode();
        return await ParseRpcResponseAsync(response);
    }

    public async Task<(JsonElement Payload, bool IsError)> CallToolAsync(string name, object? arguments = null)
    {
        var response = await PostRawAsync(new
        {
            jsonrpc = "2.0",
            id = _nextId++,
            method = "tools/call",
            @params = new
            {
                name,
                arguments = arguments ?? new { }
            }
        });
        response.EnsureSuccessStatusCode();
        var rpc = await ParseRpcResponseAsync(response);
        if (rpc.TryGetProperty("error", out var rpcError))
        {
            return (rpcError, true);
        }

        var result = rpc.GetProperty("result");
        var isError = result.TryGetProperty("isError", out var isErrProp) && isErrProp.GetBoolean();
        if (result.TryGetProperty("structuredContent", out var structured) && structured.ValueKind != JsonValueKind.Null)
        {
            return (structured, isError);
        }
        if (result.TryGetProperty("content", out var content) && content.ValueKind == JsonValueKind.Array && content.GetArrayLength() > 0)
        {
            var text = content[0].GetProperty("text").GetString() ?? "";
            if (!isError)
            {
                try
                {
                    using var doc = JsonDocument.Parse(text);
                    return (doc.RootElement.Clone(), false);
                }
                catch (JsonException)
                {
                }
            }
            return (content[0].Clone(), isError);
        }
        return (result.Clone(), isError);
    }

    private static async Task<JsonElement> ParseRpcResponseAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        var mediaType = response.Content.Headers.ContentType?.MediaType;
        if (string.Equals(mediaType, "text/event-stream", StringComparison.OrdinalIgnoreCase))
        {
            foreach (var line in body.Split('\n'))
            {
                var trimmed = line.Trim();
                if (trimmed.StartsWith("data:", StringComparison.Ordinal))
                {
                    var data = trimmed["data:".Length..].Trim();
                    if (!string.IsNullOrEmpty(data))
                    {
                        using var sseDoc = JsonDocument.Parse(data);
                        return sseDoc.RootElement.Clone();
                    }
                }
            }
            throw new InvalidOperationException($"No SSE data line found in MCP response: {body}");
        }

        using var doc = JsonDocument.Parse(body);
        return doc.RootElement.Clone();
    }
}
