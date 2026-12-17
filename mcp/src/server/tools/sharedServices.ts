import { OpportunityService } from "../../opportunities/services/opportunityService.js";
import { PreparationService } from "../../opportunities/services/preparationService.js";

/**
 * Shared, lazily created application services.
 *
 * Route runs its MCP transport in stateless mode, which builds a fresh MCP
 * server for every request. Tools must therefore not create their own
 * services when they are registered, or each request would open a new
 * database client and rebuild its dependencies. They ask for the shared
 * instances here instead.
 *
 * Provider caches live in the shared provider manager, which these services
 * already use by default.
 */
let opportunityService: OpportunityService | undefined;
let preparationService: PreparationService | undefined;

export function getOpportunityService(): OpportunityService {
  return (opportunityService ??= new OpportunityService());
}

export function getPreparationService(): PreparationService {
  return (preparationService ??= new PreparationService());
}
