using RecipeApi.Dto;
using System.Security.Cryptography;
using System.Diagnostics.CodeAnalysis;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace RecipeApi.Services;

public sealed record CurrentRecoveryUnitAlias(string Locale, string Text);
public sealed record CurrentRecoveryUnit(string Id, string Family, GroceryRational Factor, string? CountKind,
    CurrentRecoveryUnitAlias[] Aliases);
public sealed record CurrentRecoveryFoodLabels(string? En, string? Fr);
public sealed record CurrentRecoveryFoodAlias(string Locale, string Text, string MatchKey, string Relation,
    string SourceRef, DateTimeOffset ReviewedAt);
public sealed record CurrentRecoveryFood(Guid Id, string Revision, CurrentRecoveryFoodLabels Labels,
    Dictionary<string, string> Qualifiers, string Status, CurrentRecoveryFoodAlias[] Aliases);
public sealed record CurrentRecoveryDictionaryRelease(string Revision, string SourceRef, CurrentRecoveryFood[] Foods);
public sealed record CurrentRecoveryFoodMapping(Guid RecipeId, Guid IngredientLineId, string ContentRevision,
    Guid FoodId, string FoodRevision, string DictionaryRevision, string MappingRevision, string Origin,
    string? SourceRef, string? EvidenceSourceRevision, string[] ProtectedFields);
public sealed record CurrentRecoveryDictionary(int Version, CurrentRecoveryUnit[] Units,
    CurrentRecoveryDictionaryRelease[] Releases, CurrentRecoveryFoodMapping[] Mappings);
public sealed record CurrentRecoveryFoodOverride(Guid Id, string Revision, Guid? FoodId, string? DictionaryRevision,
    string? FallbackKey, string? ShoppingName, string? GrocerySection, string[] ProtectedFields,
    DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt);
public sealed record CurrentRecoveryFoodOverrides(int Version, Guid HouseholdId, CurrentRecoveryFoodOverride[] Overrides);

public sealed record FoodMappingObservation(string? Value);
public sealed record FoodVocabularyReference(string Revision, string Sha256);
public sealed record FoodVocabularyDocument(int Version, string Revision, string SourceRef,
    CurrentRecoveryUnit[] Units, CurrentRecoveryDictionaryRelease[] Releases);
public sealed record FoodVocabularyMatch(string DictionaryRevision, CurrentRecoveryFood Food);

// Raw operation authority is owned, never an alias to provider/storage buffers.
public sealed class FoodVocabularyCapture
{
    private readonly byte[] bytes;
    private FoodVocabularyDefinitions? _definitions;
    public FoodVocabularyReference Reference { get; }
    public int ResolverPolicyVersion { get; }
    public byte[] RawBytes => bytes.ToArray();
    [JsonConstructor]
    public FoodVocabularyCapture(FoodVocabularyReference reference, int resolverPolicyVersion, byte[] rawBytes)
    {
        Reference = reference;
        ResolverPolicyVersion = resolverPolicyVersion;
        bytes = rawBytes?.ToArray() ?? throw new InvalidDataException("Vocabulary bytes are absent.");
    }
    public FoodVocabularyDefinitions Definitions()
    {
        if (_definitions is not null) return _definitions;
        FoodVocabularyDefinitions.ValidateReference(Reference);
        if (ResolverPolicyVersion != 1 || FoodVocabularyDefinitions.Sha256(bytes) != Reference.Sha256)
            throw new InvalidDataException("Captured vocabulary policy or raw hash differs.");
        var definitions = FoodVocabularyDefinitions.Read(bytes);
        if (definitions.Revision != Reference.Revision) throw new InvalidDataException("Vocabulary revision differs from its reference.");
        _definitions = definitions;
        return definitions;
    }
}

public sealed class FoodVocabularyAuthority
{
    private readonly FoodVocabularyCapture[] captures;
    private bool _validated;
    public FoodVocabularyReference? ActiveRef { get; }
    public FoodVocabularyCapture[] Captures => captures.ToArray();
    [JsonConstructor]
    public FoodVocabularyAuthority(FoodVocabularyReference? activeRef, FoodVocabularyCapture[] captures)
    {
        ActiveRef = activeRef;
        this.captures = captures?.ToArray() ?? throw new InvalidDataException("Captured vocabulary documents are absent.");
    }
    public void Validate()
    {
        if (_validated) return;
        var seen = new HashSet<FoodVocabularyReference>();
        var revisions = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in captures)
        {
            if (item is null || !seen.Add(item.Reference)) throw new InvalidDataException("Duplicate vocabulary authority.");
            _ = item.Definitions();
            if (!revisions.Add(item.Reference.Revision)) throw new InvalidDataException("Conflicting vocabulary revision.");
        }
        if (ActiveRef is not null && !seen.Contains(ActiveRef)) throw new InvalidDataException("Active vocabulary document is absent.");
        _validated = true;
    }
    public FoodVocabularyDefinitions? ActiveDefinitions()
    {
        Validate();
        return ActiveRef is null ? null : captures.Single(x => x.Reference == ActiveRef).Definitions();
    }
    public FoodVocabularyCapture Find(FoodVocabularyReference reference)
    {
        Validate();
        return captures.SingleOrDefault(x => x.Reference == reference)
            ?? throw new InvalidDataException("Required retained vocabulary authority is absent.");
    }
}

// The live version1 codec reuses recovery's definition records. Historical
// archive/V1/V3 validators retain their original policy and wire derivation.
public sealed class FoodVocabularyDefinitions
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true
    };

    private static readonly HashSet<string> GuidPropertyNames = new(
        ["id", "recipeId", "ingredientLineId", "foodId", "operationId", "decidingOperationId"],
        StringComparer.Ordinal);
    private static readonly HashSet<string> ValidUnitFamilies = new(
        ["mass", "volume", "count", "cup", "tsp", "tbsp"],
        StringComparer.Ordinal);
    private static readonly HashSet<string> UnityFactorFamilies = new(
        ["count", "cup", "tsp", "tbsp"],
        StringComparer.Ordinal);
    private static readonly Dictionary<string, string> BucketToFamily = new(StringComparer.Ordinal)
    {
        ["g"] = "mass",
        ["ml"] = "volume",
        ["cup"] = "cup",
        ["tsp"] = "tsp",
        ["tbsp"] = "tbsp"
    };
    private static readonly HashSet<string> ValidFoodStatuses = new(
        ["validated", "unresolved", "retired"],
        StringComparer.Ordinal);
    private static readonly HashSet<string> ValidLocales = new(["en", "fr"], StringComparer.Ordinal);
    private static readonly GroceryRational UnityFactor = new("1", "1");

    private readonly FoodVocabularyDocument document;
    private readonly Dictionary<string, FoodVocabularyMatch?> aliases = new(StringComparer.Ordinal);
    private readonly Dictionary<(string, string), FoodVocabularyMatch?> releaseAliases = [];
    private readonly Dictionary<(string, Guid), CurrentRecoveryFood> foods = [];

    public string Revision => document.Revision;
    public static string Sha256(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
    public static string MatchKey(string text) => Regex.Replace(text.Normalize(NormalizationForm.FormC).Trim().ToLowerInvariant(), @"\s+", " ");
    internal static void Require([DoesNotReturnIf(false)] bool valid) { if (!valid) throw new InvalidDataException("Invalid food vocabulary authority."); }
    internal static void ValidateReference(FoodVocabularyReference? reference) => Require(reference is not null
        && Regex.IsMatch(reference.Revision ?? "", @"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$", RegexOptions.CultureInvariant)
        && Regex.IsMatch(reference.Sha256 ?? "", @"^[a-f0-9]{64}$", RegexOptions.CultureInvariant));

    internal static T ReadStrict<T>(string raw)
    {
        try
        {
            using var parsed = JsonDocument.Parse(raw);
            ValidateUniqueJsonProperties(parsed.RootElement);
            return parsed.RootElement.Deserialize<T>(Json) ?? throw new InvalidDataException("Missing food vocabulary facts.");
        }
        catch (JsonException error) { throw new InvalidDataException("Malformed food vocabulary facts.", error); }
    }

    public static FoodVocabularyDefinitions Read(byte[] bytes)
    {
        try { return new(ReadStrict<FoodVocabularyDocument>(new UTF8Encoding(false, true).GetString(bytes))); }
        catch (DecoderFallbackException error) { throw new InvalidDataException("Vocabulary is not valid UTF-8.", error); }
    }

    private FoodVocabularyDefinitions(FoodVocabularyDocument value)
    {
        document = value;
        ValidateReference(new(value.Revision, new string('0', 64)));
        Require(value.Version == 1 && HasText(value.SourceRef) && value.Units is not null && value.Releases is { Length: > 0 });
        ValidateUnits(value.Units!);
        ValidateReleases(value);
    }

    private static bool HasText(string? text) => !string.IsNullOrWhiteSpace(text);
    private static bool IsValidLocale(string? locale) => locale is not null && ValidLocales.Contains(locale);
    private static string CanonicalJson<T>(T value) => StructuredRecipeContentStore.NormalizeJson(JsonSerializer.Serialize(value, Json));

    private static void ValidateUniqueJsonProperties(JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in value.EnumerateObject())
            {
                Require(names.Add(property.Name));
                if (GuidPropertyNames.Contains(property.Name) && property.Value.ValueKind == JsonValueKind.String
                    && Guid.TryParse(property.Value.GetString(), out var id))
                    Require(property.Value.GetString() == id.ToString("D"));
                ValidateUniqueJsonProperties(property.Value);
            }
        }
        else if (value.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in value.EnumerateArray()) ValidateUniqueJsonProperties(item);
        }
    }

    private static void ValidateUnits(CurrentRecoveryUnit[] units)
    {
        var unitIds = new HashSet<string>(StringComparer.Ordinal);
        var unitAliases = new HashSet<(string, string)>();
        foreach (var unit in units)
        {
            Require(unit is not null && HasText(unit.Id) && unitIds.Add(unit.Id) && unit.Aliases is { Length: > 0 }
                && ValidUnitFamilies.Contains(unit.Family)
                && unit.Factor is not null && unit.Factor.N != "0" && QuantityMath.IsCanonical(new("scalar", unit.Factor))
                && (unit.Family == "count" ? HasText(unit.CountKind) : unit.CountKind is null));
            if (UnityFactorFamilies.Contains(unit!.Family)) Require(unit.Factor == UnityFactor);
            foreach (var alias in unit.Aliases)
            {
                Require(alias is not null && IsValidLocale(alias.Locale) && HasText(alias.Text)
                    && unitAliases.Add((alias.Locale, MatchKey(alias.Text))));
                var known = GroceryUnit.Read(alias!.Text);
                if (BucketToFamily.TryGetValue(known.Bucket, out var family))
                    Require(unit.Family == family && QuantityMath.Parse($"{known.Numerator}/{known.Denominator}") == new GroceryQuantity("scalar", unit.Factor));
            }
        }
    }

    private void ValidateReleases(FoodVocabularyDocument value)
    {
        Require(value.Releases!.All(x => x is not null) && value.Releases.Count(x => x.Revision == value.Revision) == 1);
        var releases = new HashSet<string>(StringComparer.Ordinal);
        var revisions = new Dictionary<(Guid, string), string>();
        var qualifiers = new Dictionary<Guid, string>();

        foreach (var release in value.Releases!)
        {
            Require(release is not null && HasText(release.Revision) && HasText(release.SourceRef)
                && releases.Add(release.Revision) && release.Foods is not null);
            var ids = new HashSet<Guid>();
            var exact = new Dictionary<(string, string), Guid>();
            foreach (var food in release!.Foods)
                ValidateFood(food, release.Revision, value.Revision, ids, exact, qualifiers, revisions);
        }
    }

    private void ValidateFood(CurrentRecoveryFood? food, string releaseRevision, string activeRevision,
        HashSet<Guid> ids, Dictionary<(string, string), Guid> exact,
        Dictionary<Guid, string> qualifiers, Dictionary<(Guid, string), string> revisions)
    {
        Require(food is not null && food.Id != Guid.Empty && ids.Add(food.Id) && HasText(food.Revision) && food.Labels is not null
            && (food.Labels.En is null || HasText(food.Labels.En)) && (food.Labels.Fr is null || HasText(food.Labels.Fr))
            && ValidFoodStatuses.Contains(food.Status) && food.Qualifiers is not null
            && food.Qualifiers.All(x => HasText(x.Key) && HasText(x.Value)) && food.Aliases is not null);
        if (food!.Status == "validated") Require(food.Labels.En is not null || food.Labels.Fr is not null);

        var purchase = CanonicalJson(food.Qualifiers);
        if (qualifiers.TryGetValue(food.Id, out var prior)) Require(prior == purchase);
        else qualifiers.Add(food.Id, purchase);

        var content = CanonicalJson(food);
        if (revisions.TryGetValue((food.Id, food.Revision), out var previous)) Require(content == previous);
        else revisions.Add((food.Id, food.Revision), content);

        var unique = new HashSet<(string, string)>();
        foreach (var alias in food.Aliases)
        {
            Require(alias is not null && IsValidLocale(alias.Locale) && HasText(alias.Text) && alias.MatchKey == MatchKey(alias.Text)
                && alias.Relation == "exact" && HasText(alias.SourceRef) && alias.ReviewedAt != default
                && unique.Add((alias.Locale, alias.MatchKey)));
            if (food.Status != "validated") continue;

            var releaseMatch = new FoodVocabularyMatch(releaseRevision, food);
            RecordAliasMatch(releaseAliases, (releaseRevision, alias!.MatchKey), releaseMatch, food.Id);
            if (releaseRevision != activeRevision) continue;

            var key = (alias.Locale, alias.MatchKey);
            Require(!exact.TryGetValue(key, out var old) || old == food.Id);
            exact[key] = food.Id;
            RecordAliasMatch(aliases, alias.MatchKey, releaseMatch, food.Id);
        }

        foods.Add((releaseRevision, food.Id), food);
    }

    private static void RecordAliasMatch<TKey>(Dictionary<TKey, FoodVocabularyMatch?> index, TKey key,
        FoodVocabularyMatch match, Guid foodId) where TKey : notnull
    {
        if (!index.TryGetValue(key, out var existing)) index.Add(key, match);
        else if (existing?.Food.Id != foodId) index[key] = null; // Ambiguity never selects an arbitrary food.
    }

    private static CurrentRecoveryFood CloneFood(CurrentRecoveryFood food) => new(
        food.Id,
        food.Revision,
        food.Labels,
        new Dictionary<string, string>(food.Qualifiers, StringComparer.Ordinal),
        food.Status,
        food.Aliases.ToArray());

    public FoodVocabularyMatch? Resolve(string phrase)
    {
        if (!aliases.TryGetValue(MatchKey(phrase), out var match) || match is null) return null;
        return match with { Food = CloneFood(match.Food) };
    }
    internal FoodVocabularyMatch? ResolveInRelease(string phrase, string release)
    {
        if (!releaseAliases.TryGetValue((release, MatchKey(phrase)), out var match) || match is null) return null;
        return match with { Food = CloneFood(match.Food) };
    }
    internal CurrentRecoveryFood RequireFood(string release, Guid id, string foodRevision)
    {
        Require(foods.TryGetValue((release, id), out var food) && food.Status == "validated" && food.Revision == foodRevision);
        return food!;
    }
    internal void ValidateCompatible(FoodVocabularyDefinitions previous)
    {
        foreach (var ((release, id), food) in foods)
        {
            foreach (var prior in previous.foods.Values.Where(x => x.Id == id))
            {
                Require(CanonicalJson(food.Qualifiers) == CanonicalJson(prior.Qualifiers));
                if (food.Revision == prior.Revision) Require(CanonicalJson(food) == CanonicalJson(prior));
            }
            if (previous.foods.TryGetValue((release, id), out var sameRelease))
                Require(CanonicalJson(food) == CanonicalJson(sameRelease));
        }
    }
}
