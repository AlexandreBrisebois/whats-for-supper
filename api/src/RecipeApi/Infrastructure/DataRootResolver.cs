namespace RecipeApi.Infrastructure;

public sealed class DataRootResolver(IConfiguration configuration)
{
    public string Root =>
        Environment.GetEnvironmentVariable("DATA_ROOT")
        ?? configuration["DataRoot"]
        ?? "/data";
}
