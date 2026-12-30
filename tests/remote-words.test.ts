import { describe, expect, it } from "vitest";

import { locationMatch, normalizeMatchingPrefs } from "../src/lib/matching.js";
import { countryFromName } from "../src/lib/geo/countries.js";
import { placeInfo, unpinnedCountries } from "../src/lib/geo/places.js";
import {
  NEGATION_AFTER_WORDS,
  NEGATION_WORDS,
  REMOTE_WORDS,
  WEAK_REMOTE_WORDS,
  WORK_WORDS,
} from "../src/lib/world-words.js";
import { foldText } from "../src/lib/geo/fold.js";

/** Remote with no place given, by language: open to a user anywhere. */
const OPEN: Record<string, string[]> = {
  Spanish: [
    "Trabajo remoto",
    "Trabajo a distancia",
    "Modalidad remota",
    "Desde casa",
    "Totalmente remoto",
  ],
  Portuguese: [
    "Trabalho remoto",
    "Vaga remota",
    "Trabalho 100% remoto",
    "Remoto/Híbrido",
    "Modelo remoto",
  ],
  French: [
    "Travail à distance",
    "Télétravail complet",
    "Travail à domicile",
    "Télé-travail",
    "Télétravail partiel",
  ],
  Italian: ["Lavoro da remoto", "Smart working", "Lavoro agile", "Lavoro da casa"],
  German: [
    "Home-Office",
    "Remote-Arbeit",
    "Remote möglich",
    "Vollständig remote",
    "Arbeiten von zu Hause",
  ],
  Dutch: ["Op afstand", "Thuiswerken", "Volledig remote", "Werken op afstand"],
  Polish: ["Praca zdalna", "Praca z domu", "W pełni zdalna", "Możliwość pracy zdalnej"],
  Swedish: ["Distansarbete", "På distans", "Hemarbete", "Arbeta hemifrån"],
  Danish: ["Fjernarbejde", "Arbejde hjemmefra"],
  Norwegian: ["Hjemmekontor", "Fjernarbeid"],
  Finnish: ["Etätyö", "Kokonaan etätyö"],
  Czech: ["Práce na dálku", "Práce z domova", "Home office možný"],
  Turkish: ["Uzaktan çalışma", "Evden çalışma", "Tamamen uzaktan"],
  Russian: ["Удаленная работа", "Полностью удалённая работа", "Дистанционно", "Работа из дома"],
  Ukrainian: ["Віддалена робота", "Дистанційно", "Робота з дому"],
  Arabic: ["عن بعد", "العمل عن بعد", "عمل عن بُعد", "العمل من المنزل"],
  Hebrew: ["עבודה מרחוק", "מרחוק", "עבודה מהבית"],
  Hindi: ["घर से काम", "रिमोट", "वर्क फ्रॉम होम"],
  Japanese: [
    "フルリモート",
    "リモートワーク",
    "在宅勤務",
    "在宅勤務可",
    "テレワーク",
    "在宅",
    "フルリモート可",
  ],
  Korean: ["재택근무", "원격근무", "원격 근무", "재택", "전면 재택근무 가능"],
  "Chinese, simplified": ["远程办公", "在家办公", "居家办公", "远程工作"],
  "Chinese, traditional": ["遠端工作", "在家工作", "遠端", "遠距工作"],
  Indonesian: ["Kerja dari rumah", "Kerja jarak jauh"],
  Vietnamese: ["Làm việc từ xa", "Làm việc tại nhà"],
  Thai: ["ทำงานจากที่บ้าน", "ทำงานที่บ้าน"],
};

describe("remote with no place, in many languages", () => {
  it.each(Object.entries(OPEN))("%s reads as open to anywhere", (_language, texts) => {
    for (const text of texts) {
      const { remote, remoteCountries } = placeInfo(text);
      expect({ text, remote, remoteCountries }).toEqual({
        text,
        remote: true,
        remoteCountries: "anywhere",
      });
    }
  });

  it("matches a user who takes remote roles, wherever they are", () => {
    const prefs = normalizeMatchingPrefs({
      preferred_locations: ["nairobi", "kenya"],
      work_setups: ["remote", "hybrid", "on_site"],
    });
    for (const text of Object.values(OPEN).flat()) {
      expect(locationMatch(text, prefs).eligible, text).toBe(true);
    }
  });
});

describe("remote with a place", () => {
  it.each([
    ["Trabajo remoto, México", "MX"],
    ["Trabalho remoto - Brasil", "BR"],
    ["Travail à distance, Lyon", "FR"],
    ["Home-Office, Berlin", "DE"],
    ["東京フルリモート", "JP"],
    ["東京（在宅）", "JP"],
    ["台北遠端工作", "TW"],
    ["上海 远程办公", "CN"],
    ["서울 (재택근무)", "KR"],
    ["Удаленная работа, Москва", "RU"],
    ["עבודה מרחוק, תל אביב", "IL"],
    ["กรุงเทพ ทำงานที่บ้าน", "TH"],
    ["Praca zdalna PL", "PL"],
    ["Madrid (a distancia)", "ES"],
  ])("%s is limited to it", (text, country) => {
    expect(placeInfo(text)).toMatchObject({ remote: true, remoteCountries: [country] });
  });

  it.each([
    ["Deutschlandweit (remote)", "DE"],
    ["Bundesweit, Homeoffice", "DE"],
    ["Österreichweit remote", "AT"],
    ["Schweizweit remote", "CH"],
  ])("%s names its one country", (text, country) => {
    expect(placeInfo(text).remoteCountries).toEqual([country]);
  });

  it("leaves a nationwide word that could be any country's alone", () => {
    expect(placeInfo("全国リモート").remoteCountries).toEqual([]);
  });
});

describe("what isn't remote, or isn't known to be", () => {
  it.each([
    "Educación a Distancia, Madrid",
    "Universidad a Distancia",
    "Studium na dálku, Brno",
    "Pendidikan jarak jauh, Jakarta",
    "Đào tạo từ xa",
    "التعليم عن بعد",
    "לימודים מרחוק",
    "在宅医療",
    "遠距教學",
    "Praca hybrydowa",
  ])("%s", (text) => {
    expect(placeInfo(text).remote).toBe(false);
  });

  it.each([
    "sin trabajo remoto",
    "sans télétravail",
    "Berlin (ohne Homeoffice)",
    "bez pracy zdalnej",
    "geen thuiswerk",
    "без удаленной работы",
    "リモート不可",
    "東京、在宅勤務不可",
    "재택근무 불가",
  ])("%s is a refusal", (text) => {
    expect(placeInfo(text).remote).toBe(false);
  });

  it("never opens a remote role whose text holds something unread", () => {
    for (const text of ["Remote PA", "Remote - OP", "不支持远程办公", "Remote - XYZ"]) {
      expect(placeInfo(text).remoteCountries, text).toEqual([]);
    }
  });

  it("lets a country's code in an open limit in", () => {
    const prefs = normalizeMatchingPrefs({
      preferred_locations: ["pune", "india"],
      work_setups: ["remote", "hybrid", "on_site"],
    });
    expect(locationMatch("Remote, IN", prefs).eligible).toBe(true);
    expect(locationMatch("Remote, PA", prefs).eligible).toBe(false);
  });
});

describe("the lists", () => {
  it("hold folded text, each entry once", () => {
    for (const list of [
      REMOTE_WORDS,
      WEAK_REMOTE_WORDS,
      WORK_WORDS,
      NEGATION_WORDS,
      NEGATION_AFTER_WORDS,
    ]) {
      expect(list.filter((entry) => foldText(entry) !== entry)).toEqual([]);
      expect(new Set(list).size).toBe(list.length);
    }
  });
});

// About 100 ms each when this was written; the limit only catches a jump to quadratic time.
it.each(["在宅", "リモート不可", "a distancia ", "عن بعد ", "без ", "ทำงาน", "ON-"])(
  "reads 100,000 characters of %j in linear time",
  (unit) => {
    const text = `${unit.repeat(Math.ceil(100_000 / unit.length))}x`;
    const start = performance.now();
    placeInfo(text);
    expect(performance.now() - start).toBeLessThan(5_000);
  },
);

describe("Mobile, the city", () => {
  // "Mobile" is also the first word of "mobile Arbeit".
  it.each(["Mobile, AL", "Mobile, AL, USA", "Mobile, AL (Hybrid)", "Mobile, Alabama"])(
    "keeps its country in %s",
    (location) => {
      const info = placeInfo(location);
      expect([...info.namedCountries, ...unpinnedCountries(info)]).toEqual(["US"]);
      expect(info.remote).toBe(false);
    },
  );

  it("isn't Albania", () => {
    expect(countryFromName("Mobile, AL")).toBeNull();
  });

  it.each(["Mobile Arbeit, Deutschland", "Mobiles Arbeiten, Deutschland", "Berlin, mobile Arbeit"])(
    "still reads %s as remote",
    (location) => {
      const info = placeInfo(location);
      expect(info.remote).toBe(true);
      expect(info.countries).toEqual(["DE"]);
    },
  );
});
