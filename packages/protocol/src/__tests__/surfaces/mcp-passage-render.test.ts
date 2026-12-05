import { describe, expect, it } from "vitest";
import {
  SoulOpenPointerPassageResponseSchema,
  SoulRecallPassageResponseSchema,
  quotePassageText,
  renderPassageOpenPointerText,
  renderPassageRecallText,
  type PassageDirectoryEntry,
  type PassageSourceItem,
  type SoulOpenPointerPassageResponse,
  type SoulRecallPassageResponse
} from "../../surfaces/mcp-types.js";

function makeSourceItem(overrides: Partial<PassageSourceItem> = {}): PassageSourceItem {
  return {
    kind: "source_passage",
    rank: 1,
    label: "R01",
    payload_available: true,
    fragments: [{ start_byte: 0, end_byte: 11, text: "hello world" }],
    coverage: {
      covered_intervals: [{ start_byte: 0, end_byte: 11 }],
      retained_extent: "body",
      more_before: false,
      more_after: false,
      next_offset: null,
      original_fidelity: "original_body"
    },
    ...overrides
  };
}

it("streams the same quoted passage text across Unicode chunk boundaries", () => {
  const text = `${"x".repeat(15)}😀"é\u202e\n${"\\".repeat(19)}末`;
  const end = new TextEncoder().encode(text).length;
  const source = makeSourceItem();
  const page = makeRecallPage({ items: [{ ...source,
    fragments: [{ start_byte: 0, end_byte: end, text }],
    coverage: { ...source.coverage, covered_intervals: [{ start_byte: 0, end_byte: end }] }
  }] });
  const chunks: string[] = [];
  renderPassageRecallText(page, { writeChunk: chunk => chunks.push(chunk) });
  expect(chunks.join("")).toBe(renderPassageRecallText(page));
  expect(chunks.join("")).toContain("😀\\\"é\\u202e");
});

function makeRecallPage(overrides: Partial<SoulRecallPassageResponse> = {}): SoulRecallPassageResponse {
  return SoulRecallPassageResponseSchema.parse({
    response_view: "passage",
    passage_version: 1,
    passage_kind: "page",
    delivery_id: "delivery_render_test",
    total_count: 1,
    items: [makeSourceItem()],
    ...overrides
  });
}

function makeDirEntry(overrides: Partial<PassageDirectoryEntry> = {}): PassageDirectoryEntry {
  return {
    kind: "directory_statement",
    label: "R02",
    date: "2026-05-01",
    line: "Opening line that is long enough to save bytes",
    producer: "first-message",
    in_pool: false,
    attribution: {
      status: "quoted",
      recorded_role: "user",
      opening_quote: "Opening line that is long enough to save bytes"
    },
    ...overrides
  };
}

describe("Wave 2A passage recall-page wire compression", () => {
  it("elides exact single-line first-message duplicate opening lines only when strictly saving UTF-8 bytes", () => {
    // 1. Qualifying first-message exact single-line duplicate -> line=opening, omit `  > `
    const exactEntry = makeDirEntry();
    const page1 = makeRecallPage({ items: [], total_count: 1, directory: [exactEntry] });
    const rendered1 = renderPassageRecallText(page1);
    expect(rendered1).toContain("[DIR R02 | date=2026-05-01 | derived:first-message | in_pool=false | attribution=quoted(user) | line=opening]");
    expect(rendered1).toContain(`  | ${quotePassageText(exactEntry.line)}`);
    expect(rendered1).not.toContain(`  > ${quotePassageText(exactEntry.line)}`);

    // 2. Clipped-prefix, shorter, differently spaced, multiline, and source-statements-v1 fallbacks MUST keep `  > `
    const fallbacks: PassageDirectoryEntry[] = [
      makeDirEntry({
        label: "R02",
        line: "Clipped prefix line",
        attribution: { status: "quoted", recorded_role: "user", opening_quote: "Clipped prefix line…" }
      }),
      makeDirEntry({
        label: "R03",
        line: "Shorter",
        attribution: { status: "quoted", recorded_role: "user", opening_quote: "Shorter quote in opening" }
      }),
      makeDirEntry({
        label: "R04",
        line: "Spacing  differs",
        attribution: { status: "quoted", recorded_role: "user", opening_quote: "Spacing differs" }
      }),
      makeDirEntry({
        label: "R05",
        line: "Line one\nLine two",
        attribution: { status: "quoted", recorded_role: "user", opening_quote: "Line one\nLine two" }
      }),
      makeDirEntry({
        label: "R06",
        producer: "source-statements-v1",
        line: "Extracted statement identical to opening quote",
        attribution: { status: "quoted", recorded_role: "user", opening_quote: "Extracted statement identical to opening quote" }
      })
    ];
    const fallbackText = renderPassageRecallText(makeRecallPage({ items: [], total_count: 5, directory: fallbacks }));
    expect(fallbackText).not.toContain("line=opening");
    for (const entry of fallbacks) {
      expect(fallbackText).toContain(`  | ${quotePassageText(entry.attribution!.opening_quote!)}`);
      for (const line of entry.line.split("\n")) {
        expect(fallbackText).toContain(`  > ${quotePassageText(line)}`);
      }
    }

    // 3. Byte-saving boundary: ` | line=opening` is 15 bytes; `\n  > "12345678"` is 15 bytes (tie -> do NOT elide);
    // `\n  > "123456789"` is 16 bytes (strictly saves 1 byte -> DO elide); multibyte `"ééééé"` is 17 bytes -> DO elide.
    const tie8 = makeDirEntry({
      label: "R02",
      line: "12345678",
      attribution: { status: "quoted", opening_quote: "12345678" }
    });
    const tieText = renderPassageRecallText(makeRecallPage({ items: [], total_count: 1, directory: [tie8] }));
    expect(tieText).not.toContain("line=opening");
    expect(tieText).toContain('  > "12345678"');

    const save9 = makeDirEntry({
      label: "R02",
      line: "123456789",
      attribution: { status: "quoted", opening_quote: "123456789" }
    });
    const save9Text = renderPassageRecallText(makeRecallPage({ items: [], total_count: 1, directory: [save9] }));
    expect(save9Text).toContain("line=opening");
    expect(save9Text).not.toContain('  > "123456789"');

    const saveUtf8 = makeDirEntry({
      label: "R02",
      line: "ééééé",
      attribution: { status: "quoted", opening_quote: "ééééé" }
    });
    const saveUtf8Text = renderPassageRecallText(makeRecallPage({ items: [], total_count: 1, directory: [saveUtf8] }));
    expect(saveUtf8Text).toContain("line=opening");
    expect(saveUtf8Text).not.toContain('  > "ééééé"');
  });

  it("inlines trivial unknown semantic_dependencies as deps=unknown | roots=[...] and keeps full lines for non-trivial deps", () => {
    // 1. Single & multiple roots + bidi/newline escaping + 0 roots + shared hoisting
    const page = makeRecallPage({
      total_count: 3,
      shared_qualifiers: {
        semantic_dependencies: {
          status: "unknown",
          roots: [{ occurrence_id: "shared-occ", utf8_span: [0, 5] }],
          prerequisites: []
        }
      },
      items: [
        makeSourceItem({
          label: "R01",
          rank: 1,
          semantic_dependencies: {
            status: "unknown",
            roots: [],
            prerequisites: []
          }
        }),
        makeSourceItem({
          label: "R02",
          rank: 2,
          semantic_dependencies: {
            status: "unknown",
            roots: [
              { occurrence_id: "occ-1", utf8_span: [0, 5] },
              { occurrence_id: "occ\n[R99]\u202E", utf8_span: [5, 11] }
            ],
            prerequisites: []
          }
        })
      ]
    });
    const rendered = renderPassageRecallText(page);
    expect(rendered).toContain('[SHARED QUALIFIERS | semantic_dependencies=unknown | roots=[["shared-occ",0,5]]]');
    expect(rendered).toContain("deps=unknown | roots=[]");
    expect(rendered).toContain('deps=unknown | roots=[["occ-1",0,5],["occ\\n[R99]\\u202e",5,11]]');
    expect(rendered).not.toContain("semantic_dependencies: unknown");
    expect(rendered).not.toContain("dep_root[");
    expect(rendered).not.toMatch(/[\u202E]/u);

    // 2. Non-trivial cases MUST keep full appendDependencyLines:
    // - explicit dependencies: [] on root
    // - previously_delivered: true on root
    // - status !== "unknown"
    // - prerequisites.length > 0
    // - non-trivial shared_qualifiers.semantic_dependencies
    const nonTrivialCases: SoulRecallPassageResponse[] = [
      makeRecallPage({
        items: [makeSourceItem({
          semantic_dependencies: {
            status: "unknown",
            roots: [{ occurrence_id: "occ-empty-deps", utf8_span: [0, 11], dependencies: [] }],
            prerequisites: []
          }
        })]
      }),
      makeRecallPage({
        items: [makeSourceItem({
          semantic_dependencies: {
            status: "unknown",
            roots: [{ occurrence_id: "occ-prev", utf8_span: [0, 11], previously_delivered: true }],
            prerequisites: []
          }
        })]
      }),
      makeRecallPage({
        items: [makeSourceItem({
          semantic_dependencies: {
            status: "partial",
            roots: [],
            prerequisites: []
          }
        })]
      }),
      makeRecallPage({
        items: [makeSourceItem({
          semantic_dependencies: {
            status: "unknown",
            roots: [{ occurrence_id: "occ-with-prereq", utf8_span: [0, 11] }],
            prerequisites: [{ status: "omitted" }]
          }
        })]
      })
    ];
    for (const c of nonTrivialCases) {
      const text = renderPassageRecallText(c);
      expect(text).not.toContain("roots=[");
      expect(text).toContain("semantic_dependencies:");
    }

    const nonTrivialShared = makeRecallPage({
      shared_qualifiers: {
        semantic_dependencies: {
          status: "unknown",
          roots: [{ occurrence_id: "shared-explicit", utf8_span: [0, 4], dependencies: [] }],
          prerequisites: []
        }
      }
    });
    const nonTrivialSharedText = renderPassageRecallText(nonTrivialShared);
    expect(nonTrivialSharedText).toContain("[SHARED QUALIFIERS | semantic_dependencies=unknown]");
    expect(nonTrivialSharedText).not.toContain("roots=[");
    expect(nonTrivialSharedText).toContain("shared semantic_dependencies: unknown");
    expect(nonTrivialSharedText).toContain('dep_root[\\"shared-explicit\\"]');
  });

  it("renders compact source#rank, retained_complete, and prev_turn/next_turn on recall pages while keeping fallbacks", () => {
    const page = makeRecallPage({
      total_count: 5,
      items: [
        // Matching rank & label, complete coverage, both turns checked
        makeSourceItem({
          label: "R01",
          rank: 1,
          continuity: { session_alias: "S1", prev_label: "R00", next_label: "R02", has_prev_turn: true, has_next_turn: true }
        }),
        // Non-matching label & rank, reduced fidelity still retained_complete, mixed continuity
        makeSourceItem({
          label: "R05",
          rank: 2,
          coverage: {
            covered_intervals: [{ start_byte: 0, end_byte: 11 }],
            retained_extent: "excerpt",
            more_before: false,
            more_after: false,
            next_offset: null,
            original_fidelity: "reduced"
          },
          continuity: { prev_label: "R04", has_prev_turn: false, has_next_turn: "unknown" }
        }),
        // Absent rank -> `source`, partial coverage -> explicit flags
        makeSourceItem({
          label: "R06",
          rank: undefined,
          coverage: {
            covered_intervals: [{ start_byte: 0, end_byte: 11 }],
            retained_extent: "body",
            more_before: false,
            more_after: true,
            next_offset: 11,
            original_fidelity: "original_body"
          },
          continuity: { prev_label: "R05", next_label: "R07", has_prev_turn: "unknown", has_next_turn: true }
        }),
        // Unavailable payload -> unknown bounds remain explicit
        makeSourceItem({
          label: "R07",
          rank: 4,
          payload_available: false,
          fragments: [],
          coverage: {
            covered_intervals: [],
            retained_extent: "body",
            more_before: "unknown",
            more_after: "unknown",
            next_offset: null,
            original_fidelity: "original_body"
          }
        })
      ]
    });

    const text = renderPassageRecallText(page);
    expect(text).toContain("[R01 | source#1 | time=undisclosed | bytes 0..11 | extent=body | retained_complete | session=S1 | prev_turn=R00 | next_turn=R02]");
    expect(text).toContain("[R05 | source#2 | time=undisclosed | bytes 0..11 | extent=excerpt | fidelity=reduced | retained_complete | prev=R04 | has_prev=false | has_next=unknown]");
    expect(text).toContain("[R06 | source | time=undisclosed | bytes 0..11 | extent=body | more_before=false | more_after=true | next_offset=11 | prev=R05 | next_turn=R07 | has_prev=unknown]");
    expect(text).toContain("[R07 | source#4 | time=undisclosed | bytes none | extent=body | more_before=unknown | more_after=unknown | next_offset=null]");
    expect(text).not.toContain("kind=source_passage");
    expect(text).not.toContain("rank=");
  });

  it("hoists uniform directory producer and opening attribution only when directory.length >= 2 and uniform", () => {
    const continuation = {
      schema_version: 1 as const,
      continuation_id: "c-1",
      query_id: "q-1",
      snapshot_id: `sha256:${"a".repeat(64)}`,
      result_version: "ordinary-native-field.v16",
      expires_at: "2026-06-02T00:00:00.000Z",
      cursor: "cur-1"
    };

    // 1. Uniform producer + uniform quoted(user) opening + continuation stays in header
    const uniformWithRole = renderPassageRecallText(makeRecallPage({
      items: [],
      total_count: 2,
      continuation,
      directory: [
        makeDirEntry({ label: "R02", line: "First uniform turn long enough" , attribution: { status: "quoted", recorded_role: "user", opening_quote: "First uniform turn long enough" } }),
        makeDirEntry({ label: "R03", line: "Second uniform turn different", attribution: { status: "quoted", recorded_role: "user", opening_quote: "Second uniform opening quote" } })
      ]
    }));
    expect(uniformWithRole).toContain("[PASSAGE PAGE v1 | delivery_id=delivery_render_test | matched_sources=2 | page_items=0 | directory=2]");
    expect(uniformWithRole).toContain('[CONTINUATION | next_page=true | continuation=delivery_render_test | cursor=cur-1 | expires_at=2026-06-02T00:00:00.000Z]');
    expect(uniformWithRole).not.toContain("continuation_json=");
    expect(uniformWithRole).not.toContain("sha256:");
    expect(uniformWithRole).toContain('[DIRECTORY | count=2 | all_derived:first-message | all_openings=quoted(user) | note="derived navigation summaries; open with soul.open_pointer"]');
    expect(uniformWithRole).not.toContain("[DIR R02 | date=2026-05-01 | derived:");
    expect(uniformWithRole).not.toContain("attribution=quoted");
    // Continuation stays before directory
    expect(uniformWithRole.indexOf("[CONTINUATION |")).toBeLessThan(uniformWithRole.indexOf("[DIRECTORY |"));

    const compactV1Continuation = renderPassageRecallText(makeRecallPage({
      items: [],
      total_count: 2,
      continuation,
      directory: [
        makeDirEntry({ label: "R02", line: "First uniform turn long enough", attribution: { status: "quoted", recorded_role: "user", opening_quote: "First uniform turn long enough" } }),
        makeDirEntry({ label: "R03", line: "Second uniform turn different", attribution: { status: "quoted", recorded_role: "user", opening_quote: "Second uniform opening quote" } })
      ]
    }), { format: "compact_v1" });
    expect(compactV1Continuation).toContain("[PASSAGE PAGE v1 | delivery_id=delivery_render_test | total_count=2 | items=0 | directory=2]");
    expect(compactV1Continuation).toContain(`continuation_json=${quotePassageText(JSON.stringify(continuation))}`);
    expect(compactV1Continuation).toContain("all_derived:first-message");

    const legacyContinuation = renderPassageRecallText(makeRecallPage({ items: [], total_count: 2, continuation }), { format: "legacy_v1" });
    expect(legacyContinuation).toContain("total_count=2 | items=0");
    expect(legacyContinuation).toContain(`continuation_json=${quotePassageText(JSON.stringify(continuation))}`);

    // 2. Uniform quoted without recorded_role -> all_openings=quoted
    const uniformNoRole = renderPassageRecallText(makeRecallPage({
      items: [],
      total_count: 2,
      directory: [
        makeDirEntry({ label: "R02", line: "Turn one", attribution: { status: "quoted", opening_quote: "Turn one quote" } }),
        makeDirEntry({ label: "R03", line: "Turn two", attribution: { status: "quoted", opening_quote: "Turn two quote" } })
      ]
    }));
    expect(uniformNoRole).toContain("all_derived:first-message | all_openings=quoted |");
    expect(uniformNoRole).not.toContain("attribution=");

    // 3. Mixed producer + mixed role / missing opening keeps both local
    const mixed = renderPassageRecallText(makeRecallPage({
      items: [],
      total_count: 3,
      directory: [
        makeDirEntry({ label: "R02", producer: "first-message", attribution: { status: "quoted", recorded_role: "user", opening_quote: "A" } }),
        makeDirEntry({ label: "R03", producer: "source-statements-v1", attribution: { status: "quoted", recorded_role: "assistant", opening_quote: "B" } }),
        makeDirEntry({ label: "R04", producer: "first-message", attribution: { status: "unavailable" } })
      ]
    }));
    expect(mixed).toContain('[DIRECTORY | count=3 | note="derived navigation summaries; open with soul.open_pointer"]');
    expect(mixed).not.toContain("all_derived:");
    expect(mixed).not.toContain("all_openings=");
    expect(mixed).toContain("derived:first-message");
    expect(mixed).toContain("derived:source-statements-v1");
    expect(mixed).toContain("attribution=quoted(user)");
    expect(mixed).toContain("attribution=quoted(assistant)");
    expect(mixed).toContain("attribution=unavailable");

    // 4. Quoted without opening_quote on one entry disables all_openings hoisting
    const missingOpening = renderPassageRecallText(makeRecallPage({
      items: [],
      total_count: 2,
      directory: [
        makeDirEntry({ label: "R02", attribution: { status: "quoted", recorded_role: "user", opening_quote: "Has opening" } }),
        makeDirEntry({ label: "R03", attribution: { status: "quoted", recorded_role: "user" } })
      ]
    }));
    expect(missingOpening).toContain("all_derived:first-message");
    expect(missingOpening).not.toContain("all_openings=");
    expect(missingOpening).toContain("attribution=quoted(user)");

    // 5. directory.length === 1 stays local (no all_derived / all_openings)
    const singleDir = renderPassageRecallText(makeRecallPage({
      items: [],
      total_count: 1,
      directory: [makeDirEntry({ label: "R02" })]
    }));
    expect(singleDir).toContain('[DIRECTORY | count=1 | note="derived navigation summaries; open with soul.open_pointer"]');
    expect(singleDir).toContain("derived:first-message");
    expect(singleDir).toContain("attribution=quoted(user)");
  });

  it("preserves existing verbose spelling on renderPassageOpenPointerText (PASSAGE READ v1 and [ADJ ...])", () => {
    const readResponse: SoulOpenPointerPassageResponse = SoulOpenPointerPassageResponseSchema.parse({
      response_view: "passage",
      passage_version: 1,
      passage_kind: "read",
      delivery_id: "delivery_read_1",
      label: "R01",
      item: makeSourceItem({
        label: "R01",
        rank: 1,
        continuity: { session_alias: "S1", prev_label: "R00", next_label: "R02", has_prev_turn: true, has_next_turn: true },
        semantic_dependencies: {
          status: "unknown",
          roots: [{ occurrence_id: "occ-read", utf8_span: [0, 11] }],
          prerequisites: []
        }
      }),
      adjacent: [{
        relation: "next_round_in_session",
        step: 1,
        delivery_id: "delivery_read_1",
        label: "R02",
        passage: makeSourceItem({
          label: "R02",
          rank: undefined,
          continuity: { session_alias: "S1", prev_label: "R01", has_prev_turn: true, has_next_turn: false },
          semantic_dependencies: {
            status: "unknown",
            roots: [{ occurrence_id: "occ-adj", utf8_span: [0, 11] }],
            prerequisites: []
          }
        })
      }]
    });

    const rendered = renderPassageOpenPointerText(readResponse);
    expect(rendered).toContain("[PASSAGE READ v1 | delivery_id=delivery_read_1 | label=R01]");
    expect(rendered).toContain("[R01 | rank=1 | kind=source_passage | time=undisclosed | bytes 0..11 | extent=body | more_before=false | more_after=false | next_offset=null | session=S1 | prev=R00 | next=R02 | has_prev=true | has_next=true]");
    expect(rendered).toContain("[R02 | kind=source_passage | time=undisclosed | bytes 0..11 | extent=body | more_before=false | more_after=false | next_offset=null | session=S1 | prev=R01 | has_prev=true | has_next=false]");
    expect(rendered).toContain(quotePassageText("semantic_dependencies: unknown (roots=1, prerequisites=0)"));
    expect(rendered).toContain(quotePassageText('dep_root["occ-read"] utf8_span=0..11 | deps=unknown'));
    expect(rendered).toContain(quotePassageText('dep_root["occ-adj"] utf8_span=0..11 | deps=unknown'));
    expect(rendered).not.toContain("source#");
    expect(rendered).not.toContain("retained_complete");
    expect(rendered).not.toContain("prev_turn=");
    expect(rendered).not.toContain("next_turn=");
    expect(rendered).not.toContain("roots=[");
  });

  it("blocks first-message line=opening elision for CR, LF, NEL, U+2028, and U+2029 line breaks", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["CR", "Melanie: first line\rsecond line"],
      ["LF", "Melanie: first line\nsecond line"],
      ["NEL", "Melanie: first line\u0085second line"],
      ["LS", "Melanie: first line\u2028second line"],
      ["PS", "Melanie: first line\u2029second line"]
    ];
    for (const [_label, text] of cases) {
      const entry = makeDirEntry({
        label: "R11",
        producer: "first-message",
        line: text,
        attribution: { status: "quoted", recorded_role: "user", opening_quote: text, start_byte: 0, end_byte: Buffer.byteLength(text) }
      });
      const rendered = renderPassageRecallText(makeRecallPage({ items: [], total_count: 1, directory: [entry] }));
      expect(rendered).not.toContain("line=opening");
      expect(rendered).toContain(`  | ${quotePassageText(text)}`);
      expect(rendered).toContain("  > ");
    }
  });

  it("supports legacy_v1 recall-page rendering for saved 47.1.0/47.2.0 archive validation", () => {
    const page = makeRecallPage({
      total_count: 2,
      items: [
        makeSourceItem({
          label: "R01",
          rank: 1,
          continuity: { session_alias: "S1", prev_label: "R00", next_label: "R02", has_prev_turn: true, has_next_turn: true },
          semantic_dependencies: {
            status: "unknown",
            roots: [{ occurrence_id: "D1:1", utf8_span: [0, 11] }],
            prerequisites: []
          }
        })
      ],
      directory: [
        makeDirEntry({ label: "R02" }),
        makeDirEntry({ label: "R03" })
      ]
    });
    const legacy = renderPassageRecallText(page, { format: "legacy_v1" });
    expect(legacy).toContain("[R01 | rank=1 | kind=source_passage | time=undisclosed | bytes 0..11 | extent=body | more_before=false | more_after=false | next_offset=null | session=S1 | prev=R00 | next=R02 | has_prev=true | has_next=true]");
    expect(legacy).toContain(quotePassageText("semantic_dependencies: unknown (roots=1, prerequisites=0)"));
    expect(legacy).toContain(quotePassageText('dep_root["D1:1"] utf8_span=0..11 | deps=unknown'));
    expect(legacy).toContain('[DIRECTORY | count=2 | note="derived navigation summaries; open with soul.open_pointer"]');
    expect(legacy).not.toContain("all_derived:");
    expect(legacy).not.toContain("all_openings=");
    expect(legacy).not.toContain("line=opening");
    expect(legacy).not.toContain("retained_complete");
    expect(renderPassageRecallText(makeRecallPage({ items: [], total_count: 0 }), { format: "legacy_v1" }))
      .toContain('"empty recall page: no matching items"');
  });
});
