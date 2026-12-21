using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;
using RecipeApi.Services.Ai;

namespace RecipeApi.Services;

public class GeminiEmbeddingProvider : IEmbeddingProvider
{
    public const string DefaultModelId = GeminiOptions.DefaultEmbeddingModelId;

    public static string ResolveModelId(IConfiguration? configuration = null) =>
        GeminiOptions.FromConfiguration(configuration).EmbeddingModelId;

    private readonly IHttpClientFactory httpClientFactory;
    private readonly IAiCapabilityService _aiCapability;
    private readonly DemoModeOptions _demoMode;
    private readonly GeminiOptions _options;

    public GeminiEmbeddingProvider(
        IConfiguration configuration,
        IHttpClientFactory httpClientFactory,
        IOptions<GeminiOptions>? geminiOptions = null)
        : this(configuration, httpClientFactory, ActiveAiCapabilityService.Instance, geminiOptions)
    {
    }

    [ActivatorUtilitiesConstructor]
    public GeminiEmbeddingProvider(
        IConfiguration configuration,
        IHttpClientFactory httpClientFactory,
        IAiCapabilityService aiCapability,
        IOptions<GeminiOptions>? geminiOptions = null)
    {
        this.httpClientFactory = httpClientFactory;
        _aiCapability = aiCapability;
        _demoMode = new(configuration);
        _options = geminiOptions?.Value ?? GeminiOptions.FromConfiguration(configuration);
    }

    internal bool IsAiActive => _aiCapability.IsActive;

    public async Task<float[]> GenerateAsync(string text, CancellationToken ct = default)
    {
        _demoMode.EnsureAiAvailable();
        if (!_aiCapability.IsActive)
            throw new InvalidOperationException($"AI embeddings are unavailable while AI status is {_aiCapability.Status}.");
        if (string.IsNullOrWhiteSpace(text)) return [];

        using var client = httpClientFactory.CreateClient();
        client.DefaultRequestHeaders.Add("x-goog-api-key", _options.ApiKey);

        var model = _options.EmbeddingModelId.StartsWith("models/", StringComparison.Ordinal)
            ? _options.EmbeddingModelId["models/".Length..]
            : _options.EmbeddingModelId;
        var endpoint = new Uri(new Uri(new Uri(_options.Endpoint).GetLeftPart(UriPartial.Authority)), $"/v1beta/models/{Uri.EscapeDataString(model)}:embedContent");
        try
        {
            var response = await client.PostAsJsonAsync(endpoint, new
            {
                model = $"models/{model}",
                content = new { parts = new[] { new { text } } },
                outputDimensionality = _options.EmbeddingDimensions
            }, ct);

            if (!response.IsSuccessStatusCode)
            {
                var body = await response.Content.ReadAsStringAsync(ct);
                throw new HttpRequestException(
                    $"Gemini embedding request failed with status {response.StatusCode}: {body}",
                    null,
                    response.StatusCode);
            }

            var result = await response.Content.ReadFromJsonAsync<GeminiEmbeddingResponse>(cancellationToken: ct);
            return result?.Embedding?.Values ?? [];
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            await _aiCapability.RecordExceptionAsync(ex, ct);
            throw;
        }
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private class GeminiEmbeddingResponse
    {
        [JsonPropertyName("embedding")]
        public GeminiEmbeddingData? Embedding { get; set; }
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private class GeminiEmbeddingData
    {
        [JsonPropertyName("values")]
        public float[]? Values { get; set; }
    }
}
