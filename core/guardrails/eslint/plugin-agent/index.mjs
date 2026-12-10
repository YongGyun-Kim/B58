import noComments from "./rules/no-comments.mjs";
import noCrossBoundaryImport from "./rules/no-cross-boundary-import.mjs";
import noGenericEffectWrapper from "./rules/no-generic-effect-wrapper.mjs";
import noGuardrailDisable from "./rules/no-guardrail-disable.mjs";
import noRawEffect from "./rules/no-raw-effect.mjs";
import noTimerWorkaround from "./rules/no-timer-workaround.mjs";

export default {
  meta: { name: "eslint-plugin-agent", version: "0.2.0" },
  rules: {
    "no-comments": noComments,
    "no-cross-boundary-import": noCrossBoundaryImport,
    "no-generic-effect-wrapper": noGenericEffectWrapper,
    "no-guardrail-disable": noGuardrailDisable,
    "no-raw-effect": noRawEffect,
    "no-timer-workaround": noTimerWorkaround,
  },
};
