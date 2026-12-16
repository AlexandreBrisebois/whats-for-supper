using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public class PortableSearchSidecarDto
{
    [JsonPropertyName("schemaVersion")]
    public int SchemaVersion { get; set; }

    [Required]
    [JsonPropertyName("documentText")]
    public required string DocumentText { get; set; }

    [Required]
    [JsonPropertyName("searchMetadata")]
    public required string SearchMetadata { get; set; }

    [JsonPropertyName("embeddingModel")]
    public string? EmbeddingModel { get; set; }

    [JsonPropertyName("embeddingVersion")]
    public string? EmbeddingVersion { get; set; }

    [Required]
    [JsonPropertyName("embeddingStatus")]
    public required string EmbeddingStatus { get; set; }

    [JsonPropertyName("embeddingFingerprint")]
    public string? EmbeddingFingerprint { get; set; }

    [Required]
    [JsonPropertyName("sourceFingerprint")]
    public required string SourceFingerprint { get; set; }

    [JsonPropertyName("embedding")]
    public float[]? Embedding { get; set; }
}
