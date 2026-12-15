// Bundled into the Worker. tests/server.test.js fails when this list differs from levels/index.json.
import l01 from "../../levels/01.json" with { type: "json" };
import l02 from "../../levels/02.json" with { type: "json" };
import l03 from "../../levels/03.json" with { type: "json" };
import l04 from "../../levels/04.json" with { type: "json" };
import l05 from "../../levels/05.json" with { type: "json" };
import l06 from "../../levels/06.json" with { type: "json" };

export const LEVELS = Object.fromEntries([l01, l02, l03, l04, l05, l06].map((l) => [l.id, l]));
