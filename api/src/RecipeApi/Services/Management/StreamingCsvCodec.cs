using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

internal static class StreamingCsvCodec
{
    public const string IngredientCategoriesHeader = "normalized_key,grocery_section,confidence,source,created_at";
    private const int StreamBufferSize = 16384;
    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);

    public static string EscapeField(string value)
    {
        if (value.Contains(',') || value.Contains('"') || value.Contains('\n') || value.Contains('\r'))
            return $"\"{value.Replace("\"", "\"\"")}\"";
        return value;
    }

    public static async Task WriteIngredientCategoriesAsync(
        string path,
        IEnumerable<IngredientCategory> categories,
        CancellationToken ct)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await using var stream = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None, StreamBufferSize, useAsync: true);
        await using var writer = new StreamWriter(stream, Utf8NoBom, StreamBufferSize);
        await writer.WriteLineAsync(IngredientCategoriesHeader.AsMemory(), ct);
        foreach (var cat in categories)
        {
            ct.ThrowIfCancellationRequested();
            var createdAt = cat.CreatedAt.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
            var line = string.Concat(
                EscapeField(cat.NormalizedKey), ",",
                EscapeField(cat.GrocerySection), ",",
                cat.Confidence.ToString(CultureInfo.InvariantCulture), ",",
                EscapeField(cat.Source), ",",
                createdAt);
            await writer.WriteLineAsync(line.AsMemory(), ct);
        }
        await writer.FlushAsync(ct);
    }

    public static async IAsyncEnumerable<(int LineNumber, string[] Fields, string RawRecord)> ReadRecordsAsync(
        string path,
        [EnumeratorCancellation] CancellationToken ct = default)
    {
        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, StreamBufferSize, useAsync: true);
        using var reader = new StreamReader(stream, Utf8NoBom, detectEncodingFromByteOrderMarks: true, StreamBufferSize);

        var lineNumber = 0;
        var currentLine = 1;
        var fields = new List<string>();
        var field = new StringBuilder();
        var raw = new StringBuilder();
        var inQuotes = false;
        var atFieldStart = true;
        var hasContent = false;
        var charBuffer = new char[1];
        int? pendingChar = null;

        async Task<int> ReadNextCharAsync()
        {
            if (pendingChar.HasValue)
            {
                var next = pendingChar.Value;
                pendingChar = null;
                return next;
            }
            var read = await reader.ReadAsync(charBuffer.AsMemory(0, 1), ct);
            return read == 0 ? -1 : charBuffer[0];
        }

        while (true)
        {
            ct.ThrowIfCancellationRequested();
            var ch = await ReadNextCharAsync();
            if (ch == -1)
            {
                if (hasContent || fields.Count > 0 || field.Length > 0)
                {
                    fields.Add(field.ToString());
                    yield return (lineNumber == 0 ? currentLine : lineNumber, fields.ToArray(), raw.ToString());
                }
                yield break;
            }

            if (lineNumber == 0) lineNumber = currentLine;

            if (inQuotes)
            {
                raw.Append((char)ch);
                if (ch == '"')
                {
                    var next = await ReadNextCharAsync();
                    if (next == '"')
                    {
                        field.Append('"');
                        raw.Append('"');
                    }
                    else
                    {
                        inQuotes = false;
                        pendingChar = next == -1 ? null : next;
                    }
                }
                else
                {
                    field.Append((char)ch);
                    if (ch == '\r')
                    {
                        var next = await ReadNextCharAsync();
                        if (next == '\n')
                        {
                            field.Append('\n');
                            raw.Append('\n');
                        }
                        else
                        {
                            pendingChar = next == -1 ? null : next;
                        }
                        currentLine++;
                    }
                    else if (ch == '\n')
                    {
                        currentLine++;
                    }
                }
                continue;
            }

            if (atFieldStart && ch == '"')
            {
                inQuotes = true;
                atFieldStart = false;
                hasContent = true;
                raw.Append((char)ch);
                continue;
            }

            if (ch == ',')
            {
                fields.Add(field.ToString());
                field.Clear();
                raw.Append((char)ch);
                atFieldStart = true;
                hasContent = true;
                continue;
            }

            if (ch == '\r' || ch == '\n')
            {
                if (ch == '\r')
                {
                    var next = await ReadNextCharAsync();
                    if (next != '\n' && next != -1)
                        pendingChar = next;
                }

                fields.Add(field.ToString());
                field.Clear();
                currentLine++;

                var emitted = (lineNumber, fields.ToArray(), raw.ToString());
                fields.Clear();
                raw.Clear();
                lineNumber = 0;
                atFieldStart = true;
                hasContent = false;
                yield return emitted;
                continue;
            }

            field.Append((char)ch);
            raw.Append((char)ch);
            atFieldStart = false;
            hasContent = true;
        }
    }
}
