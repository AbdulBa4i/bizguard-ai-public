import type { Recommendation } from '../types/bizguard';

export function RecommendationEvidence({ matchedConditions }: {
  matchedConditions: Recommendation['matched_conditions'];
}) {
  if (!matchedConditions?.length) {
    return <p>Review conditions were not recorded for this assessment.</p>;
  }

  return (
    <div>
      <strong>Why this was suggested</strong>
      <ul>
        {matchedConditions.map(condition => <li key={condition}>{condition}</li>)}
      </ul>
    </div>
  );
}
