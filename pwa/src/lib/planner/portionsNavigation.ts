/** Only the mounted portions editor owns this temporary continuation boundary. */
let owner: ((continueNavigation: () => void) => void) | undefined;
export function registerPortionsDeparture(request: (continueNavigation: () => void) => void) {
  owner = request;
  return () => {
    if (owner === request) owner = undefined;
  };
}
export function requestPortionsDeparture(continueNavigation: () => void): boolean {
  if (!owner) return false;
  owner(continueNavigation);
  return true;
}

export function portionsReturnPath(value: string | null): string | undefined {
  return value && /^\/(recipes|planner)\?/.test(value) ? value : undefined;
}
