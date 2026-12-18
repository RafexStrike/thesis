import { clamp } from "./posterior.js";

const INITIAL_WEIGHTS = {
  surprise: 0.22,
  novelty: 0.18,
  diagnosticValue: 0.22,
  difficulty: 0.12,
  independentEvidence: 0.16,
  recurrence: 0.10,
};

/** @type {(keyof typeof INITIAL_WEIGHTS)[]} */
export const MEMORY_FEATURES = [
  "surprise",
  "novelty",
  "diagnosticValue",
  "difficulty",
  "independentEvidence",
  "recurrence",
];

/**
 * A transparent online linear value estimator. It predicts *observed future
 * learning gain*, not a causal per-memory effect. Causal claims require the
 * randomized exposure experiment implemented in the service layer.
 */
export class MemoryValueModel {
  /** @param {{weights?:Record<string,number>,bias?:number,learningRate?:number,updates?:number}} [state] */
  constructor(state = {}) {
    /** @type {Record<keyof typeof INITIAL_WEIGHTS, number>} */
    this.weights = { ...INITIAL_WEIGHTS, ...(state.weights ?? {}) };
    /** @type {number} */
    this.bias = typeof state.bias === "number" && Number.isFinite(state.bias) ? state.bias : 0;
    /** @type {number} */
    this.learningRate = state.learningRate ?? 0.025;
    /** @type {number} */
    this.updates = state.updates ?? 0;
  }

  /** @param {Record<string,number>} features */
  predict(features) {
    const linear = MEMORY_FEATURES.reduce(
      (sum, key) => sum + this.weights[key] * clamp(features[key] ?? 0, 0, 1),
      this.bias,
    );
    return sigmoid(linear);
  }

  /**
   * Online update with inverse-propensity weighting (clipped for variance control).
   * `reward` is a normalised delayed learning outcome in [0,1].
   * @param {Record<string,number>} features
   * @param {number} reward
   * @param {number} propensity
   */
  update(features, reward, propensity = 1) {
    const target = clamp(reward, 0, 1);
    const predicted = this.predict(features);
    const error = target - predicted;
    const importanceWeight = Math.min(5, 1 / Math.max(0.05, propensity));
    for (const key of MEMORY_FEATURES) {
      const x = clamp(features[key] ?? 0, 0, 1);
      this.weights[key] = clamp(
        this.weights[key] + this.learningRate * importanceWeight * error * x,
        -2,
        2,
      );
    }
    this.bias = clamp(this.bias + this.learningRate * importanceWeight * error, -2, 2);
    this.updates += 1;
    return { predicted, target, error, importanceWeight, updates: this.updates };
  }

  toJSON() {
    return {
      weights: { ...this.weights },
      bias: this.bias,
      learningRate: this.learningRate,
      updates: this.updates,
    };
  }
}

/** @param {number} value */
function sigmoid(value) {
  return 1 / (1 + Math.exp(-value));
}
