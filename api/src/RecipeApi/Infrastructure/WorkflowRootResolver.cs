namespace RecipeApi.Infrastructure;

public sealed class WorkflowRootResolver(DataRootResolver dataRoot, IConfiguration configuration)
{
    public string Root =>
        Environment.GetEnvironmentVariable("WORKFLOWS_ROOT")
        ?? configuration["WorkflowsRoot"]
        ?? Path.Combine(dataRoot.Root, "workflows");
}
