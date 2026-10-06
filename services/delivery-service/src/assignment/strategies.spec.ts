import {
  Candidate,
  HighestRatedDriverStrategy,
  LeastBusyDriverStrategy,
  NearestDriverStrategy,
  createStrategy,
} from './strategies';

const c = (id: string, distanceMeters: number, rating: number, activeDeliveries: number): Candidate => ({
  id,
  userId: `user-${id}`,
  rating,
  activeDeliveries,
  distanceMeters,
});

describe('assignment strategies', () => {
  const far = c('far', 3000, 4.0, 0);
  const near = c('near', 500, 3.5, 2);
  const mid = c('mid', 1500, 4.8, 1);
  const input = [far, near, mid];
  const ids = (list: Candidate[]) => list.map((x) => x.id);

  it('nearest: closest first', () => {
    expect(ids(new NearestDriverStrategy().rank(input))).toEqual(['near', 'mid', 'far']);
  });

  it('rating: best rated first', () => {
    expect(ids(new HighestRatedDriverStrategy().rank(input))).toEqual(['mid', 'far', 'near']);
  });

  it('rating: equal ratings fall back to distance', () => {
    const a = c('a', 900, 5, 0);
    const b = c('b', 100, 5, 0);
    expect(ids(new HighestRatedDriverStrategy().rank([a, b]))).toEqual(['b', 'a']);
  });

  it('least-busy: fewest active deliveries first, ties by distance', () => {
    expect(ids(new LeastBusyDriverStrategy().rank(input))).toEqual(['far', 'mid', 'near']);
    const a = c('a', 900, 5, 1);
    const b = c('b', 100, 5, 1);
    expect(ids(new LeastBusyDriverStrategy().rank([a, b]))).toEqual(['b', 'a']);
  });

  it('does not mutate its input', () => {
    const copy = [...input];
    new NearestDriverStrategy().rank(input);
    expect(input).toEqual(copy);
  });

  it('factory returns the configured strategy and rejects unknown names', () => {
    expect(createStrategy('nearest')).toBeInstanceOf(NearestDriverStrategy);
    expect(createStrategy('rating')).toBeInstanceOf(HighestRatedDriverStrategy);
    expect(createStrategy('least-busy')).toBeInstanceOf(LeastBusyDriverStrategy);
    expect(() => createStrategy('random')).toThrow(/Unknown ASSIGNMENT_STRATEGY/);
  });
});