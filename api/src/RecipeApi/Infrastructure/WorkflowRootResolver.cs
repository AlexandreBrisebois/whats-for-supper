namespace RecipeApi.Infrastructure;

public sealed class WorkflowRootResolver
{
    private readonly IConfiguration _configuration;

    public WorkflowRootResolver(DataRootResolver _, IConfiguration configuration)
    {
        _configuration = configuration;
    }

    public string Root =>
        Environment.GetEnvironmentVariable("WORKFLOWS_ROOT")
        ?? _configuration["WorkflowsRoot"]
        ?? Path.Combine(AppContext.BaseDirectory, "Workflows");
}
