using System.Globalization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Services;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/recipes")]
public sealed class PdfCaptureController(RecipeDbContext db, PdfCaptureService capture) : ControllerBase
{
    [HttpPost("capture-pdf")]
    [DemoAiAction]
    [SkipWrapping]
    [ManualPdfForm]
    [RequestFormLimits(MultipartBodyLengthLimit = 20 * 1024 * 1024)]
    [RequestSizeLimit(500 * 1024 * 1024)]
    public async Task<IActionResult> Capture(
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken ct)
    {
        if (familyMemberId is null
            || !await db.FamilyMembers.AnyAsync(member => member.Id == familyMemberId.Value, ct))
            return Reject(400, "An established family member is required.");
        if (!Request.HasFormContentType || !Request.ContentType!.StartsWith("multipart/form-data", StringComparison.OrdinalIgnoreCase))
            return Reject(415, "Choose a PDF file.");

        IFormCollection form;
        try { form = await Request.ReadFormAsync(ct); }
        catch (BadHttpRequestException ex) when (ex.StatusCode == 413) { return Reject(413, "Choose a PDF up to 20 MiB."); }
        catch (InvalidDataException ex) when (ex.Message.Contains("length limit", StringComparison.OrdinalIgnoreCase)) { return Reject(413, "Choose a PDF up to 20 MiB."); }
        catch (InvalidDataException) { return Reject(400, "The upload form is invalid."); }
        if (form.Files.Count != 1 || form.Files[0].Name != "file")
            return Reject(400, "Choose exactly one PDF.");
        var file = form.Files[0];
        if (file.Length > PdfCaptureService.MaxFileBytes)
            return Reject(413, "Choose a PDF up to 20 MiB.");
        if (file.Length == 0) return Reject(400, "Choose a PDF file.");
        if (!Path.GetExtension(file.FileName).Equals(".pdf", StringComparison.OrdinalIgnoreCase)
            || !file.ContentType.Equals("application/pdf", StringComparison.OrdinalIgnoreCase))
            return Reject(415, "Choose a .pdf file with PDF content type.");
        if (form.Keys.Any(key => key is not ("rating" or "notes" or "processingPace"))
            || form["rating"].Count > 1 || form["notes"].Count > 1 || form["processingPace"].Count > 1)
            return Reject(400, "The upload metadata is invalid.");
        var rating = 0;
        if (form.ContainsKey("rating")
            && (!int.TryParse(form["rating"][0], NumberStyles.Integer, CultureInfo.InvariantCulture, out rating) || rating is < 0 or > 3))
            return Reject(400, "Choose a rating between 0 and 3.");
        if (form.ContainsKey("processingPace") && !CapturePace.IsValid(form["processingPace"][0]))
            return Reject(400, "Choose fast or economy processing.");
        try
        {
            var id = await capture.AcceptAsync(familyMemberId.Value, file, rating, form["notes"].FirstOrDefault(), form["processingPace"].FirstOrDefault(), ct);
            return Accepted(new { data = new { id } });
        }
        catch (PdfUploadTooLargeException) { return Reject(413, "Choose a PDF up to 20 MiB."); }
        catch (InvalidDataException ex) { return Reject(400, ex.Message); }
    }

    private sealed class ManualPdfFormAttribute : Attribute, IResourceFilter
    {
        public void OnResourceExecuting(ResourceExecutingContext context)
        {
            for (var i = context.ValueProviderFactories.Count - 1; i >= 0; i--)
                if (context.ValueProviderFactories[i] is FormValueProviderFactory
                    or FormFileValueProviderFactory or JQueryFormValueProviderFactory)
                    context.ValueProviderFactories.RemoveAt(i);
        }
        public void OnResourceExecuted(ResourceExecutedContext context) { }
    }

    private ObjectResult Reject(int status, string message) => StatusCode(status, new { status, message });
}
