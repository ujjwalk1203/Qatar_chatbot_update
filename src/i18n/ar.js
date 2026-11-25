// Arabic dictionary, assembled from its parts.
import { AR_COMMON } from "./ar-common.js";
import { AR_SCREENS } from "./ar-screens.js";
import { AR_SYSTEM } from "./ar-system.js";
import { AR_AUTH } from "./ar-auth.js";

export const AR = { ...AR_COMMON, ...AR_SCREENS, ...AR_AUTH, ...AR_SYSTEM };

// Messages produced by the business rules: tx() also matches these as
// patterns ("Request {a} was not found.") so stored text can be translated.
export const AR_PATTERNS = AR_SYSTEM;
