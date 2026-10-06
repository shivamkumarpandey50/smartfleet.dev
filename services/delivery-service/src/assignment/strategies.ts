export interface Candidate {
  id: string; // delivery_partners.id
  userId: string;
  rating: number;
  activeDeliveries: number;
  distanceMeters: number;
}

/** Strategy pattern: how to order the nearby available partners. Add a class, not an if/else. */
export interface DeliveryAssignmentStrategy {
  readonly name: string;
  /** Best candidate first. Must not mutate the input. */
  rank(candidates: readonly Candidate[]): Candidate[];
}

const byDistance = (a: Candidate, b: Candidate) => a.distanceMeters - b.distanceMeters;

export class NearestDriverStrategy implements DeliveryAssignmentStrategy {
  readonly name = 'nearest';
  rank(candidates: readonly Candidate[]): Candidate[] {
    return [...candidates].sort(byDistance);
  }
}

export class HighestRatedDriverStrategy implements DeliveryAssignmentStrategy {
  readonly name = 'rating';
  rank(candidates: readonly Candidate[]): Candidate[] {
    return [...candidates].sort((a, b) => b.rating - a.rating || byDistance(a, b));
  }
}

export class LeastBusyDriverStrategy implements DeliveryAssignmentStrategy {
  readonly name = 'least-busy';
  rank(candidates: readonly Candidate[]): Candidate[] {
    return [...candidates].sort((a, b) => a.activeDeliveries - b.activeDeliveries || byDistance(a, b));
  }
}

export const ASSIGNMENT_STRATEGY = 'ASSIGNMENT_STRATEGY';

/** Factory: the strategy is chosen by configuration (ASSIGNMENT_STRATEGY), unknown names fail at start-up. */
export function createStrategy(name: string): DeliveryAssignmentStrategy {
  switch (name) {
    case 'nearest':
      return new NearestDriverStrategy();
    case 'rating':
      return new HighestRatedDriverStrategy();
    case 'least-busy':
      return new LeastBusyDriverStrategy();
    default:
      throw new Error(`Unknown ASSIGNMENT_STRATEGY "${name}" (use nearest, rating or least-busy)`);
  }
}