import { expect, it } from "vitest";
import { LAST_WEEK_INSTANT, YESTERDAY_INSTANT } from "../reference/deployment.fixture.js";
import { sourceFactsSatisfyFilters } from "../../../../recall/conditional-field/query/ordinary-language.js";

it.each(["Deployment failed.", "部署失敗。", "デプロイに失敗した。", "Falló el despliegue."])(
  "keeps the retired prose guard unresolved for %s", (body) => {
    expect(sourceFactsSatisfyFilters({ event_kind: "failed_deployment" }, { content: body })).toBe("unresolved");
  }
);

it("preserves a typed time coordinate even when a legacy event predicate is unresolved", () => {
  const since = YESTERDAY_INSTANT;
  expect(sourceFactsSatisfyFilters({ event_kind: "failed_deployment", since }, { event_time: LAST_WEEK_INSTANT, root_kind: "source_record" })).toBe("false");
  expect(sourceFactsSatisfyFilters({ since }, { event_time: YESTERDAY_INSTANT, root_kind: "source_record" })).toBe("true");
});
