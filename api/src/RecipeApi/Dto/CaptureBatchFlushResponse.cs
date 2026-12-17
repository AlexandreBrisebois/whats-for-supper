using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed class CaptureBatchFlushResponse
{
    [JsonPropertyName("flushedBuckets")]
    public int FlushedBuckets { get; init; }

    [JsonPropertyName("flushedItems")]
    public int FlushedItems { get; init; }
}
