import { monthIndexFromName } from "../../memory/object-keys/normalize/month-names.js";
import { extractCalendarSurfaces, extractRelativeSurfaces } from "../../memory/object-keys/normalize/temporal-extract.js";
import { parseWeekdayToken } from "./premise-bindings.js";

const NUMERIC_CALENDAR_OR_CLOCK = /(?<![\p{L}\p{N}])(?:\p{Nd}{4}[-/.]\p{Nd}{1,2}[-/.]\p{Nd}{1,2}|\p{Nd}{1,2}:\p{Nd}{2})(?!\p{N})/u;
const YEAR_CUE = /^(?:1\d{3}|2\d{3})$|\b(?:in|since|during|before|after)\s+(?:1\d{3}|2\d{3})(?![\p{L}\p{N}]|[.,]\p{Nd})/iu;
const CJK_TEMPORAL_CUE = /(?:\p{Nd}+|[〇零一二三四五六七八九十]+)(?:年|月|日|時|时|点|點|分钟|分鐘|分間)(?![\p{Script=Latin}])|(?:星期|週|周)[一二三四五六日天]|今天|昨天|明天|昨日|明日|今朝|先週|来週|지난주|오늘|어제|내일/u;
const RELATIVE_CUE = /\b(?:yesterday|today|tomorrow|tonight|now|ago|(?:last|next|this|every)\s+(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?|weekends?))\b/iu;

/** Checks for a temporal anchor without inferring an instant from prose or a recording timestamp. */
export function hasTemporalExpressionCue(quote: string): boolean {
  const text = quote.normalize("NFKC").trim().toLowerCase();
  if (NUMERIC_CALENDAR_OR_CLOCK.test(text) || YEAR_CUE.test(text) || CJK_TEMPORAL_CUE.test(text) || RELATIVE_CUE.test(text)) return true;
  if (extractCalendarSurfaces(text).length > 0 || extractRelativeSurfaces(text).length > 0) return true;
  return [...text.matchAll(/\p{L}+/gu)].some(([token], index, tokens) => {
    if (parseWeekdayToken(token) !== undefined || (token.endsWith("s") && parseWeekdayToken(token.slice(0, -1)) !== undefined)) return true;
    if (monthIndexFromName(token) === null) return false;
    return !["may", "march", "mar"].includes(token) || ["in", "since", "during", "last", "next", "this"].includes(tokens[index - 1]?.[0] ?? "");
  });
}
