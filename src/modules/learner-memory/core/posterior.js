/** @param {{alpha:number,beta:number}} posterior */
export function betaMean(posterior) {
  return posterior.alpha / (posterior.alpha + posterior.beta);
}

/** @param {{alpha:number,beta:number}} posterior */
export function betaVariance(posterior) {
  const total = posterior.alpha + posterior.beta;
  return (posterior.alpha * posterior.beta) / (total * total * (total + 1));
}

/**
 * Update a Beta-Bernoulli learner-state estimate.
 * Assistance, repeated sessions and low novelty reduce evidence weight; difficulty
 * increases diagnostic weight. This is a heuristic evidence model, not a validated
 * psychometric model.
 * @param {{alpha:number,beta:number}} prior
 * @param {{correct:boolean,assistance:number,difficulty:number,novelty?:number,sessionRepeatCount?:number}} observation
 */
export function updateMasteryPosterior(prior, observation) {
  const assistance = clamp(observation.assistance, 0, 1);
  const difficulty = clamp(observation.difficulty, 0, 1);
  const independenceWeight = 1 - 0.65 * assistance;
  const difficultyWeight = 0.65 + 0.35 * difficulty;
  const noveltyWeight = 0.40 + 0.60 * clamp(observation.novelty ?? 1, 0, 1);
  const sessionIndependenceWeight = 1 / (1 + 0.30 * Math.max(0, observation.sessionRepeatCount ?? 0));
  const evidenceWeight = independenceWeight * difficultyWeight * noveltyWeight * sessionIndependenceWeight;
  return {
    alpha: prior.alpha + (observation.correct ? evidenceWeight : 0),
    beta: prior.beta + (observation.correct ? 0 : evidenceWeight),
    lastEvidenceWeight: evidenceWeight,
  };
}

/** @param {number} value @param {number} min @param {number} max */
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}
