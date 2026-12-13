namespace RecipeApi.Services;

public interface IValidationService
{
    void ValidateImage(IFormFile file);
    void ValidateImageCount(int count);
    void ValidateRating(int rating);
    void ValidateFinishedDishImageIndex(int index, int imageCount);
}
