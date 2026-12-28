namespace RecipeApi.Services;

internal static class StructuredRecipeSourceConversion
{
    internal static StructuredRecipeExport PrepareFreshSource(Guid id, string normalizedJson, string? sourceUrl)
    {
        var parsed = RecipeExtractionParser.ParseAndNormalize(normalizedJson);
        if (!parsed.IsSemanticallyComplete || parsed.Recipe?.RecipeIngredient is null)
            throw new InvalidDataException("Fresh source needs complete ingredient and step text.");
        var (content, _) = SchemaOrgRecipeMapper.FromSchemaOrg(id, normalizedJson, sourceUrl, authority: null, origin: "source");
        return new StructuredRecipeExport(id, content, normalizedJson);
    }

    internal static StructuredRecipeExport PrepareSynthesizedSource(Guid id, string normalizedJson)
    {
        var (content, _) = SchemaOrgRecipeMapper.FromSchemaOrg(id, normalizedJson, sourceUrl: null, authority: null, origin: "source");
        return new StructuredRecipeExport(id, content, normalizedJson);
    }
}
