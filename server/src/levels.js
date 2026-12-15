// Bundled into the Worker. tests/server.test.js fails when this list differs from levels/index.json.
import l01 from "../../levels/01.json" with { type: "json" };
import l02 from "../../levels/02.json" with { type: "json" };
import l03 from "../../levels/03.json" with { type: "json" };
import l04 from "../../levels/04.json" with { type: "json" };
import l05 from "../../levels/05.json" with { type: "json" };
import l06 from "../../levels/06.json" with { type: "json" };
import l07 from "../../levels/07.json" with { type: "json" };
import l08 from "../../levels/08.json" with { type: "json" };
import l09 from "../../levels/09.json" with { type: "json" };
import l10 from "../../levels/10.json" with { type: "json" };
import l11 from "../../levels/11.json" with { type: "json" };
import l12 from "../../levels/12.json" with { type: "json" };

import l13 from "../../levels/13.json" with { type: "json" };
import l14 from "../../levels/14.json" with { type: "json" };
import l15 from "../../levels/15.json" with { type: "json" };
import l16 from "../../levels/16.json" with { type: "json" };
import l17 from "../../levels/17.json" with { type: "json" };
import l18 from "../../levels/18.json" with { type: "json" };
import l19 from "../../levels/19.json" with { type: "json" };
import l20 from "../../levels/20.json" with { type: "json" };
import l21 from "../../levels/21.json" with { type: "json" };
import l22 from "../../levels/22.json" with { type: "json" };
import l23 from "../../levels/23.json" with { type: "json" };
import l24 from "../../levels/24.json" with { type: "json" };
export const LEVELS = Object.fromEntries([l01, l02, l03, l04, l05, l06, l07, l08, l09, l10, l11, l12, l13, l14, l15, l16, l17, l18, l19, l20, l21, l22, l23, l24].map((l) => [l.id, l]));
