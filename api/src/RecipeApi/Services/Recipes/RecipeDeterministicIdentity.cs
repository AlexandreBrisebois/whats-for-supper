using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace RecipeApi.Services.Recipes;

public static partial class RecipeDeterministicIdentity
{
    [GeneratedRegex(@"[^a-z0-9]+", RegexOptions.CultureInvariant)]
    private static partial Regex SlugNonAlnumRegex();

    [SuppressMessage("Security", "CA5350:Do Not Use Weak Cryptographic Algorithms", Justification = "RFC 9562 Section 5.5 UUIDv5 specifies SHA-1 for deterministic namespace-based identifiers.")]
    public static Guid DeriveId(Guid recipeId, string identifier)
    {
        if (recipeId == Guid.Empty)
            throw new ArgumentException("Recipe ID must be non-empty.", nameof(recipeId));
        if (string.IsNullOrWhiteSpace(identifier))
            throw new ArgumentException("Identifier must be non-empty.", nameof(identifier));

        Span<byte> nsBytes = stackalloc byte[16];
        if (!recipeId.TryWriteBytes(nsBytes, bigEndian: true, out _))
            throw new InvalidOperationException("Failed to write namespace GUID bytes.");

        var nameBytes = Encoding.UTF8.GetBytes(identifier.Trim());
        var payload = new byte[16 + nameBytes.Length];
        nsBytes.CopyTo(payload);
        nameBytes.CopyTo(payload, 16);

        var hash = SHA1.HashData(payload);
        Span<byte> uuid = stackalloc byte[16];
        hash.AsSpan(0, 16).CopyTo(uuid);
        uuid[6] = (byte)((uuid[6] & 0x0F) | 0x50);
        uuid[8] = (byte)((uuid[8] & 0x3F) | 0x80);
        return new Guid(uuid, bigEndian: true);
    }

    public static string DeriveSeedRevision(Guid recipeId, string jsonContentSha256)
    {
        var input = Encoding.UTF8.GetBytes($"{recipeId:N}:seed:{jsonContentSha256}");
        return Convert.ToHexStringLower(SHA256.HashData(input))[..32];
    }

    public static string DeriveStepTextRevision(Guid recipeId, string stepIdentifier, string stepText)
    {
        var input = Encoding.UTF8.GetBytes($"{recipeId:N}:step:{stepIdentifier}:{stepText}");
        return Convert.ToHexStringLower(SHA256.HashData(input))[..32];
    }

    public static string DeriveSupplySlug(int oneBasedIndex, string cleanName) =>
        $"supply-{oneBasedIndex:D2}-{ToKebabSlug(cleanName, "item")}";

    public static string DeriveToolSlug(int oneBasedIndex, string cleanName) =>
        $"tool-{oneBasedIndex:D2}-{ToKebabSlug(cleanName, "tool")}";

    public static string SectionIdentifier(int oneBasedSection) =>
        $"section-{oneBasedSection:D2}";

    public static string StepIdentifier(int oneBasedSection, int oneBasedStep) =>
        $"step-{oneBasedSection:D2}-{oneBasedStep:D2}";

    public static string DirectionIdentifier(int oneBasedSection, int oneBasedStep, int oneBasedDirection = 1) =>
        $"dir-{oneBasedSection:D2}-{oneBasedStep:D2}-{oneBasedDirection:D2}";

    public static string BindingIdentifier(int oneBasedSection, int oneBasedStep, int oneBasedBinding) =>
        $"bind-{oneBasedSection:D2}-{oneBasedStep:D2}-{oneBasedBinding:D2}";

    private static string ToKebabSlug(string value, string fallback)
    {
        if (string.IsNullOrWhiteSpace(value))
            return fallback;

        var decomposed = value.Trim().Normalize(NormalizationForm.FormD);
        var ascii = new StringBuilder(decomposed.Length);
        foreach (var c in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)
                ascii.Append(char.ToLowerInvariant(c));
        }

        var slug = SlugNonAlnumRegex().Replace(ascii.ToString(), "-").Trim('-');
        if (slug.Length > 40)
            slug = slug[..40].TrimEnd('-');
        return string.IsNullOrEmpty(slug) ? fallback : slug;
    }
}
