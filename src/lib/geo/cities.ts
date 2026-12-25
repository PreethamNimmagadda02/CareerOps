/**
 * The cities job posts name, on every inhabited continent: for each, the English name, the local
 * name(s) in their own script, and common old or alternate spellings, so "Bengaluru" finds
 * "Bangalore", "München" finds "Munich" and "東京" finds "Tokyo".
 * Written by hand from the implementer's own knowledge; nothing was downloaded or copied. A city
 * or a name the author wasn't sure of is left out. A name two hiring cities share keeps both
 * ("Cambridge", "San José", "Newcastle", "Alexandria"), so on its own it gives no country; a name
 * shared with a much smaller place keeps only the hub.
 * Pure and synchronous: web client components import this file. Only literal data exists at
 * import; the lookup map is built on first use.
 */
import { nameKey } from "./fold.js";

export interface City {
  /** `${foldText(names[0])}|${country}`, e.g. "bengaluru|IN". */
  key: string;
  /** ISO 3166-1 alpha-2 code. */
  country: string;
  /** English name first (Latin script), then local name(s) in their own script, then old or alternate spellings. */
  names: readonly string[];
  /**
   * The name is an ordinary word in some language ("como" is "as" in Spanish and Portuguese), so
   * inside location text it counts only with a capital: "Como", never "Remoto como contratista".
   */
  capitalOnly?: true;
  /**
   * On its own the name is a guess: places elsewhere share it ("Palermo Soho" is in Buenos Aires,
   * "Pavia, Iloilo" in the Philippines). It counts as an unpinned country, so nobody is blocked by
   * it; "Palermo, Italy" pins Italy because "Italy" does.
   */
  guess?: true;
}

export const CITIES: readonly City[] = [
  // ——— Asia ———
  // India
  {
    key: "bengaluru|IN",
    country: "IN",
    names: ["Bengaluru", "Bangalore", "बेंगलुरु", "बैंगलोर", "ಬೆಂಗಳೂರು"],
  },
  { key: "mumbai|IN", country: "IN", names: ["Mumbai", "Bombay", "मुंबई", "मुम्बई"] },
  {
    key: "delhi|IN",
    country: "IN",
    names: ["Delhi", "New Delhi", "Delhi NCR", "दिल्ली", "नई दिल्ली"],
  },
  { key: "gurugram|IN", country: "IN", names: ["Gurugram", "Gurgaon", "गुरुग्राम", "गुड़गांव"] },
  { key: "noida|IN", country: "IN", names: ["Noida", "नोएडा"] },
  { key: "hyderabad|IN", country: "IN", names: ["Hyderabad", "हैदराबाद", "హైదరాబాద్"] },
  { key: "chennai|IN", country: "IN", names: ["Chennai", "Madras", "चेन्नई", "சென்னை"] },
  { key: "kolkata|IN", country: "IN", names: ["Kolkata", "Calcutta", "कोलकाता", "কলকাতা"] },
  { key: "pune|IN", country: "IN", names: ["Pune", "Poona", "पुणे"] },
  { key: "ahmedabad|IN", country: "IN", names: ["Ahmedabad", "अहमदाबाद", "અમદાવાદ"] },
  { key: "jaipur|IN", country: "IN", names: ["Jaipur", "जयपुर"] },
  { key: "chandigarh|IN", country: "IN", names: ["Chandigarh", "चंडीगढ़", "ਚੰਡੀਗੜ੍ਹ"] },
  { key: "mohali|IN", country: "IN", names: ["Mohali", "मोहाली", "ਮੋਹਾਲੀ"] },
  { key: "kochi|IN", country: "IN", names: ["Kochi", "Cochin", "कोच्चि", "കൊച്ചി"] },
  {
    key: "thiruvananthapuram|IN",
    country: "IN",
    names: ["Thiruvananthapuram", "Trivandrum", "तिरुवनंतपुरम", "തിരുവനന്തപുരം"],
  },
  { key: "coimbatore|IN", country: "IN", names: ["Coimbatore", "कोयंबटूर", "கோயம்புத்தூர்"] },
  { key: "indore|IN", country: "IN", names: ["Indore", "इंदौर"] },
  { key: "nagpur|IN", country: "IN", names: ["Nagpur", "नागपुर", "नागपूर"] },
  { key: "lucknow|IN", country: "IN", names: ["Lucknow", "लखनऊ"] },
  { key: "bhubaneswar|IN", country: "IN", names: ["Bhubaneswar", "भुवनेश्वर", "ଭୁବନେଶ୍ୱର"] },
  { key: "mysuru|IN", country: "IN", names: ["Mysuru", "Mysore", "मैसूर", "ಮೈಸೂರು"] },
  { key: "mangaluru|IN", country: "IN", names: ["Mangaluru", "Mangalore", "मंगलुरु", "ಮಂಗಳೂರು"] },
  {
    key: "visakhapatnam|IN",
    country: "IN",
    names: ["Visakhapatnam", "Vizag", "विशाखापट्टनम", "విశాఖపట్నం"],
  },
  { key: "vadodara|IN", country: "IN", names: ["Vadodara", "Baroda", "वडोदरा", "વડોદરા"] },
  { key: "navi mumbai|IN", country: "IN", names: ["Navi Mumbai", "नवी मुंबई"] },
  // China
  { key: "beijing|CN", country: "CN", names: ["Beijing", "北京", "Peking"] },
  { key: "shanghai|CN", country: "CN", names: ["Shanghai", "上海"] },
  { key: "shenzhen|CN", country: "CN", names: ["Shenzhen", "深圳"] },
  { key: "guangzhou|CN", country: "CN", names: ["Guangzhou", "广州", "廣州"] },
  { key: "hangzhou|CN", country: "CN", names: ["Hangzhou", "杭州"] },
  { key: "chengdu|CN", country: "CN", names: ["Chengdu", "成都"] },
  { key: "nanjing|CN", country: "CN", names: ["Nanjing", "南京"] },
  { key: "wuhan|CN", country: "CN", names: ["Wuhan", "武汉", "武漢"] },
  { key: "xi'an|CN", country: "CN", names: ["Xi'an", "Xian", "西安"] },
  { key: "suzhou|CN", country: "CN", names: ["Suzhou", "苏州", "蘇州"] },
  { key: "tianjin|CN", country: "CN", names: ["Tianjin", "天津"] },
  { key: "chongqing|CN", country: "CN", names: ["Chongqing", "重庆", "重慶"] },
  { key: "xiamen|CN", country: "CN", names: ["Xiamen", "厦门", "廈門"] },
  { key: "qingdao|CN", country: "CN", names: ["Qingdao", "青岛", "青島"] },
  { key: "dalian|CN", country: "CN", names: ["Dalian", "大连", "大連"] },
  { key: "changsha|CN", country: "CN", names: ["Changsha", "长沙", "長沙"] },
  { key: "hefei|CN", country: "CN", names: ["Hefei", "合肥"] },
  { key: "zhuhai|CN", country: "CN", names: ["Zhuhai", "珠海"] },
  { key: "dongguan|CN", country: "CN", names: ["Dongguan", "东莞", "東莞"] },
  { key: "ningbo|CN", country: "CN", names: ["Ningbo", "宁波", "寧波"] },
  // Hong Kong SAR China
  { key: "hong kong|HK", country: "HK", names: ["Hong Kong", "香港"] },
  // Macao SAR China
  { key: "macau|MO", country: "MO", names: ["Macau", "澳門", "澳门", "Macao"] },
  // Taiwan
  { key: "taipei|TW", country: "TW", names: ["Taipei", "台北", "臺北"] },
  { key: "new taipei|TW", country: "TW", names: ["New Taipei", "新北"] },
  { key: "taichung|TW", country: "TW", names: ["Taichung", "台中", "臺中"] },
  { key: "kaohsiung|TW", country: "TW", names: ["Kaohsiung", "高雄"] },
  { key: "hsinchu|TW", country: "TW", names: ["Hsinchu", "新竹"] },
  { key: "tainan|TW", country: "TW", names: ["Tainan", "台南", "臺南"] },
  // Japan
  { key: "tokyo|JP", country: "JP", names: ["Tokyo", "東京", "東京都"] },
  { key: "osaka|JP", country: "JP", names: ["Osaka", "大阪"] },
  { key: "kyoto|JP", country: "JP", names: ["Kyoto", "京都"] },
  { key: "yokohama|JP", country: "JP", names: ["Yokohama", "横浜"] },
  { key: "nagoya|JP", country: "JP", names: ["Nagoya", "名古屋"] },
  { key: "fukuoka|JP", country: "JP", names: ["Fukuoka", "福岡"] },
  { key: "sapporo|JP", country: "JP", names: ["Sapporo", "札幌"] },
  { key: "kobe|JP", country: "JP", names: ["Kobe", "神戸"] },
  { key: "sendai|JP", country: "JP", names: ["Sendai", "仙台"] },
  { key: "hiroshima|JP", country: "JP", names: ["Hiroshima", "広島"] },
  // South Korea
  { key: "seoul|KR", country: "KR", names: ["Seoul", "서울", "서울특별시", "서울시"] },
  { key: "busan|KR", country: "KR", names: ["Busan", "부산", "부산광역시", "Pusan"] },
  { key: "incheon|KR", country: "KR", names: ["Incheon", "인천", "인천광역시"] },
  { key: "daejeon|KR", country: "KR", names: ["Daejeon", "대전", "대전광역시"] },
  { key: "daegu|KR", country: "KR", names: ["Daegu", "대구", "대구광역시"] },
  { key: "seongnam|KR", country: "KR", names: ["Seongnam", "성남", "성남시"] },
  { key: "suwon|KR", country: "KR", names: ["Suwon", "수원", "수원시"] },
  { key: "pangyo|KR", country: "KR", names: ["Pangyo", "판교"] },
  // Mongolia
  { key: "ulaanbaatar|MN", country: "MN", names: ["Ulaanbaatar", "Улаанбаатар", "Ulan Bator"] },
  // Singapore
  { key: "singapore|SG", country: "SG", names: ["Singapore", "新加坡"] },
  // Vietnam
  {
    key: "ho chi minh city|VN",
    country: "VN",
    names: [
      "Ho Chi Minh City",
      "Thành phố Hồ Chí Minh",
      "TP. Hồ Chí Minh",
      "TP.HCM",
      "Saigon",
      "Sài Gòn",
      "Ho Chi Minh",
      "HCMC",
    ],
  },
  { key: "hanoi|VN", country: "VN", names: ["Hanoi", "Hà Nội"] },
  { key: "da nang|VN", country: "VN", names: ["Da Nang", "Danang"] },
  { key: "hai phong|VN", country: "VN", names: ["Hai Phong", "Haiphong"] },
  // Thailand
  { key: "bangkok|TH", country: "TH", names: ["Bangkok", "กรุงเทพมหานคร", "กรุงเทพฯ", "กรุงเทพ"] },
  { key: "chiang mai|TH", country: "TH", names: ["Chiang Mai", "เชียงใหม่"] },
  // Malaysia
  { key: "kuala lumpur|MY", country: "MY", names: ["Kuala Lumpur"] },
  { key: "petaling jaya|MY", country: "MY", names: ["Petaling Jaya"] },
  { key: "cyberjaya|MY", country: "MY", names: ["Cyberjaya"] },
  { key: "putrajaya|MY", country: "MY", names: ["Putrajaya"] },
  { key: "penang|MY", country: "MY", names: ["Penang", "Pulau Pinang"] },
  { key: "johor bahru|MY", country: "MY", names: ["Johor Bahru"] },
  // Indonesia
  { key: "jakarta|ID", country: "ID", names: ["Jakarta"] },
  { key: "surabaya|ID", country: "ID", names: ["Surabaya"] },
  { key: "bandung|ID", country: "ID", names: ["Bandung"] },
  { key: "yogyakarta|ID", country: "ID", names: ["Yogyakarta", "Jogjakarta", "Jogja"] },
  { key: "medan|ID", country: "ID", names: ["Medan"] },
  { key: "denpasar|ID", country: "ID", names: ["Denpasar"] },
  // Philippines
  { key: "manila|PH", country: "PH", names: ["Manila", "Metro Manila"] },
  { key: "makati|PH", country: "PH", names: ["Makati"] },
  { key: "taguig|PH", country: "PH", names: ["Taguig"] },
  { key: "quezon city|PH", country: "PH", names: ["Quezon City"] },
  { key: "pasig|PH", country: "PH", names: ["Pasig"] },
  { key: "mandaluyong|PH", country: "PH", names: ["Mandaluyong"] },
  { key: "cebu city|PH", country: "PH", names: ["Cebu City", "Cebu"] },
  { key: "davao city|PH", country: "PH", names: ["Davao City", "Davao"] },
  // Cambodia
  { key: "phnom penh|KH", country: "KH", names: ["Phnom Penh"] },
  // Myanmar (Burma)
  { key: "yangon|MM", country: "MM", names: ["Yangon"] },
  // Pakistan
  { key: "karachi|PK", country: "PK", names: ["Karachi"] },
  { key: "lahore|PK", country: "PK", names: ["Lahore"] },
  { key: "islamabad|PK", country: "PK", names: ["Islamabad"] },
  { key: "rawalpindi|PK", country: "PK", names: ["Rawalpindi"] },
  { key: "faisalabad|PK", country: "PK", names: ["Faisalabad"] },
  { key: "peshawar|PK", country: "PK", names: ["Peshawar"] },
  // Bangladesh
  { key: "dhaka|BD", country: "BD", names: ["Dhaka"] },
  { key: "chattogram|BD", country: "BD", names: ["Chattogram", "Chittagong"] },
  // Sri Lanka
  { key: "colombo|LK", country: "LK", names: ["Colombo"] },
  // Nepal
  { key: "kathmandu|NP", country: "NP", names: ["Kathmandu"] },
  // Uzbekistan
  { key: "tashkent|UZ", country: "UZ", names: ["Tashkent", "Toshkent", "Ташкент"] },
  // Kyrgyzstan
  { key: "bishkek|KG", country: "KG", names: ["Bishkek", "Бишкек"] },
  // Israel
  {
    key: "tel aviv|IL",
    country: "IL",
    names: ["Tel Aviv", "תל אביב", "תל אביב-יפו", "Tel Aviv-Yafo"],
  },
  { key: "jerusalem|IL", country: "IL", names: ["Jerusalem", "ירושלים"] },
  { key: "haifa|IL", country: "IL", names: ["Haifa", "חיפה"] },
  { key: "herzliya|IL", country: "IL", names: ["Herzliya", "הרצליה"] },
  { key: "ra'anana|IL", country: "IL", names: ["Ra'anana", "רעננה", "Raanana"] },
  { key: "petah tikva|IL", country: "IL", names: ["Petah Tikva", "פתח תקווה", "Petach Tikva"] },
  { key: "be'er sheva|IL", country: "IL", names: ["Be'er Sheva", "באר שבע", "Beersheba"] },
  { key: "netanya|IL", country: "IL", names: ["Netanya", "נתניה"] },
  { key: "ramat gan|IL", country: "IL", names: ["Ramat Gan", "רמת גן"] },
  { key: "yokneam|IL", country: "IL", names: ["Yokneam", "יקנעם"] },
  // Palestinian Territories
  { key: "ramallah|PS", country: "PS", names: ["Ramallah", "رام الله"] },
  // Jordan
  { key: "amman|JO", country: "JO", names: ["Amman"] },
  // Lebanon
  { key: "beirut|LB", country: "LB", names: ["Beirut", "بيروت"] },
  // Iraq
  { key: "baghdad|IQ", country: "IQ", names: ["Baghdad", "بغداد"] },
  { key: "erbil|IQ", country: "IQ", names: ["Erbil"] },
  // Iran
  { key: "tehran|IR", country: "IR", names: ["Tehran", "تهران"] },
  // United Arab Emirates
  { key: "dubai|AE", country: "AE", names: ["Dubai", "دبي"] },
  { key: "abu dhabi|AE", country: "AE", names: ["Abu Dhabi", "أبوظبي", "أبو ظبي"] },
  { key: "sharjah|AE", country: "AE", names: ["Sharjah", "الشارقة"] },
  // Saudi Arabia
  { key: "riyadh|SA", country: "SA", names: ["Riyadh", "الرياض"] },
  { key: "jeddah|SA", country: "SA", names: ["Jeddah", "جدة"] },
  { key: "dammam|SA", country: "SA", names: ["Dammam", "الدمام"] },
  { key: "al khobar|SA", country: "SA", names: ["Al Khobar", "Khobar"] },
  // Qatar
  { key: "doha|QA", country: "QA", names: ["Doha", "الدوحة"] },
  // Bahrain
  { key: "manama|BH", country: "BH", names: ["Manama", "المنامة"] },
  // Kuwait
  { key: "kuwait city|KW", country: "KW", names: ["Kuwait City"] },
  // Oman
  { key: "muscat|OM", country: "OM", names: ["Muscat", "مسقط"] },

  // ——— Europe, with the countries that span Europe and Asia first ———
  // Türkiye
  { key: "istanbul|TR", country: "TR", names: ["Istanbul"] },
  { key: "ankara|TR", country: "TR", names: ["Ankara"] },
  { key: "izmir|TR", country: "TR", names: ["Izmir"] },
  { key: "bursa|TR", country: "TR", names: ["Bursa"] },
  // Cyprus
  { key: "nicosia|CY", country: "CY", names: ["Nicosia", "Λευκωσία"] },
  { key: "limassol|CY", country: "CY", names: ["Limassol", "Λεμεσός"] },
  // Georgia
  { key: "tbilisi|GE", country: "GE", names: ["Tbilisi", "თბილისი"] },
  { key: "batumi|GE", country: "GE", names: ["Batumi", "ბათუმი"] },
  // Armenia
  { key: "yerevan|AM", country: "AM", names: ["Yerevan", "Երևան"] },
  // Azerbaijan
  { key: "baku|AZ", country: "AZ", names: ["Baku", "Bakı"] },
  // Kazakhstan
  { key: "almaty|KZ", country: "KZ", names: ["Almaty", "Алматы", "Alma-Ata"] },
  { key: "astana|KZ", country: "KZ", names: ["Astana", "Астана", "Nur-Sultan"] },
  // Russia
  { key: "moscow|RU", country: "RU", names: ["Moscow", "Москва"] },
  {
    key: "saint petersburg|RU",
    country: "RU",
    names: ["Saint Petersburg", "Санкт-Петербург", "St. Petersburg"],
  },
  { key: "novosibirsk|RU", country: "RU", names: ["Novosibirsk", "Новосибирск"] },
  {
    key: "yekaterinburg|RU",
    country: "RU",
    names: ["Yekaterinburg", "Екатеринбург", "Ekaterinburg"],
  },
  { key: "kazan|RU", country: "RU", names: ["Kazan", "Казань"] },
  { key: "nizhny novgorod|RU", country: "RU", names: ["Nizhny Novgorod", "Нижний Новгород"] },
  // United Kingdom
  { key: "london|GB", country: "GB", names: ["London"] },
  { key: "manchester|GB", country: "GB", names: ["Manchester"] },
  { key: "birmingham|GB", country: "GB", names: ["Birmingham"] },
  { key: "edinburgh|GB", country: "GB", names: ["Edinburgh"] },
  { key: "glasgow|GB", country: "GB", names: ["Glasgow"] },
  { key: "bristol|GB", country: "GB", names: ["Bristol"] },
  { key: "leeds|GB", country: "GB", names: ["Leeds"] },
  { key: "liverpool|GB", country: "GB", names: ["Liverpool"] },
  { key: "cambridge|GB", country: "GB", names: ["Cambridge"] },
  { key: "oxford|GB", country: "GB", names: ["Oxford"] },
  { key: "belfast|GB", country: "GB", names: ["Belfast"] },
  { key: "cardiff|GB", country: "GB", names: ["Cardiff", "Caerdydd"] },
  { key: "newcastle upon tyne|GB", country: "GB", names: ["Newcastle upon Tyne", "Newcastle"] },
  { key: "sheffield|GB", country: "GB", names: ["Sheffield"] },
  { key: "nottingham|GB", country: "GB", names: ["Nottingham"] },
  { key: "leicester|GB", country: "GB", names: ["Leicester"] },
  { key: "southampton|GB", country: "GB", names: ["Southampton"] },
  { key: "brighton|GB", country: "GB", names: ["Brighton"] },
  { key: "milton keynes|GB", country: "GB", names: ["Milton Keynes"] },
  { key: "aberdeen|GB", country: "GB", names: ["Aberdeen"] },
  { key: "dundee|GB", country: "GB", names: ["Dundee"] },
  { key: "kingston upon thames|GB", country: "GB", names: ["Kingston upon Thames"] },
  // Ireland
  { key: "dublin|IE", country: "IE", names: ["Dublin", "Baile Átha Cliath"] },
  { key: "cork|IE", country: "IE", names: ["Cork"] },
  { key: "galway|IE", country: "IE", names: ["Galway"] },
  { key: "limerick|IE", country: "IE", names: ["Limerick"] },
  // Germany
  { key: "berlin|DE", country: "DE", names: ["Berlin"] },
  { key: "munich|DE", country: "DE", names: ["Munich", "München", "Muenchen"] },
  { key: "hamburg|DE", country: "DE", names: ["Hamburg"] },
  { key: "frankfurt|DE", country: "DE", names: ["Frankfurt", "Frankfurt am Main"] },
  { key: "cologne|DE", country: "DE", names: ["Cologne", "Köln", "Koeln"] },
  { key: "stuttgart|DE", country: "DE", names: ["Stuttgart"] },
  { key: "dusseldorf|DE", country: "DE", names: ["Düsseldorf", "Duesseldorf"] },
  { key: "leipzig|DE", country: "DE", names: ["Leipzig"] },
  { key: "dresden|DE", country: "DE", names: ["Dresden"] },
  { key: "hanover|DE", country: "DE", names: ["Hanover", "Hannover"] },
  { key: "nuremberg|DE", country: "DE", names: ["Nuremberg", "Nürnberg", "Nuernberg"] },
  { key: "karlsruhe|DE", country: "DE", names: ["Karlsruhe"] },
  { key: "bonn|DE", country: "DE", names: ["Bonn"] },
  { key: "essen|DE", country: "DE", names: ["Essen"] },
  { key: "dortmund|DE", country: "DE", names: ["Dortmund"] },
  { key: "mannheim|DE", country: "DE", names: ["Mannheim"] },
  { key: "heidelberg|DE", country: "DE", names: ["Heidelberg"] },
  { key: "darmstadt|DE", country: "DE", names: ["Darmstadt"] },
  { key: "aachen|DE", country: "DE", names: ["Aachen"] },
  { key: "bremen|DE", country: "DE", names: ["Bremen"] },
  { key: "potsdam|DE", country: "DE", names: ["Potsdam"] },
  { key: "walldorf|DE", country: "DE", names: ["Walldorf"] },
  // France
  { key: "paris|FR", country: "FR", names: ["Paris"] },
  { key: "lyon|FR", country: "FR", names: ["Lyon"] },
  { key: "marseille|FR", country: "FR", names: ["Marseille", "Marseilles"] },
  { key: "toulouse|FR", country: "FR", names: ["Toulouse"] },
  { key: "nantes|FR", country: "FR", names: ["Nantes"] },
  { key: "bordeaux|FR", country: "FR", names: ["Bordeaux"] },
  { key: "lille|FR", country: "FR", names: ["Lille"] },
  { key: "montpellier|FR", country: "FR", names: ["Montpellier"] },
  { key: "strasbourg|FR", country: "FR", names: ["Strasbourg"] },
  { key: "rennes|FR", country: "FR", names: ["Rennes"] },
  { key: "grenoble|FR", country: "FR", names: ["Grenoble"] },
  { key: "sophia antipolis|FR", country: "FR", names: ["Sophia Antipolis"] },
  { key: "aix-en-provence|FR", country: "FR", names: ["Aix-en-Provence"] },
  // Netherlands
  { key: "amsterdam|NL", country: "NL", names: ["Amsterdam"] },
  { key: "rotterdam|NL", country: "NL", names: ["Rotterdam"] },
  { key: "the hague|NL", country: "NL", names: ["The Hague", "Den Haag", "'s-Gravenhage"] },
  { key: "utrecht|NL", country: "NL", names: ["Utrecht"] },
  { key: "eindhoven|NL", country: "NL", names: ["Eindhoven"] },
  { key: "delft|NL", country: "NL", names: ["Delft"] },
  { key: "groningen|NL", country: "NL", names: ["Groningen"] },
  { key: "leiden|NL", country: "NL", names: ["Leiden"] },
  { key: "haarlem|NL", country: "NL", names: ["Haarlem"] },
  { key: "nijmegen|NL", country: "NL", names: ["Nijmegen"] },
  { key: "veldhoven|NL", country: "NL", names: ["Veldhoven"] },
  // Belgium
  { key: "brussels|BE", country: "BE", names: ["Brussels", "Bruxelles", "Brussel"] },
  { key: "antwerp|BE", country: "BE", names: ["Antwerp", "Antwerpen", "Anvers"] },
  { key: "ghent|BE", country: "BE", names: ["Ghent", "Gent"] },
  { key: "leuven|BE", country: "BE", names: ["Leuven", "Louvain"] },
  { key: "liege|BE", country: "BE", names: ["Liège"] },
  // Luxembourg
  { key: "luxembourg|LU", country: "LU", names: ["Luxembourg", "Luxembourg City", "Luxemburg"] },
  // Switzerland
  { key: "zurich|CH", country: "CH", names: ["Zurich"] },
  { key: "geneva|CH", country: "CH", names: ["Geneva", "Genève", "Genf"] },
  { key: "basel|CH", country: "CH", names: ["Basel", "Basle"] },
  { key: "bern|CH", country: "CH", names: ["Bern", "Berne"] },
  { key: "lausanne|CH", country: "CH", names: ["Lausanne"] },
  { key: "lugano|CH", country: "CH", names: ["Lugano"] },
  { key: "winterthur|CH", country: "CH", names: ["Winterthur"] },
  { key: "lucerne|CH", country: "CH", names: ["Lucerne", "Luzern"] },
  { key: "st. gallen|CH", country: "CH", names: ["St. Gallen", "Sankt Gallen"] },
  // Austria
  { key: "vienna|AT", country: "AT", names: ["Vienna", "Wien"] },
  { key: "graz|AT", country: "AT", names: ["Graz"] },
  { key: "linz|AT", country: "AT", names: ["Linz"] },
  { key: "salzburg|AT", country: "AT", names: ["Salzburg"] },
  { key: "innsbruck|AT", country: "AT", names: ["Innsbruck"] },
  // Italy
  { key: "rome|IT", country: "IT", names: ["Rome", "Roma"] },
  { key: "milan|IT", country: "IT", names: ["Milan", "Milano"] },
  { key: "turin|IT", country: "IT", names: ["Turin", "Torino"] },
  { key: "bologna|IT", country: "IT", names: ["Bologna"] },
  { key: "florence|IT", country: "IT", names: ["Florence", "Firenze"] },
  { key: "naples|IT", country: "IT", names: ["Naples", "Napoli"] },
  { key: "genoa|IT", country: "IT", names: ["Genoa", "Genova"] },
  { key: "pisa|IT", country: "IT", names: ["Pisa"] },
  { key: "padua|IT", country: "IT", names: ["Padua", "Padova"] },
  { key: "catania|IT", country: "IT", names: ["Catania"] },
  // Italy's other provincial capitals, so "Palermo, PA" is a city that overrules its province
  // code, never a US town. Each is a `guess`: on its own the name pins nothing. Left out: the
  // English name "Syracuse", which a US city shares, and Latina, a word in region names ("America
  // Latina"). Venice, Verona, Parma and Lodi have a US entry too: Venice, CA, Verona, WI, Parma, OH
  // and Lodi, CA hire for real, so on its own the name gives no country. Como has none: beside a US
  // entry "Como, CO" would be Colorado and block Italians.
  { key: "alessandria|IT", country: "IT", names: ["Alessandria"], guess: true },
  { key: "asti|IT", country: "IT", names: ["Asti"], guess: true },
  { key: "biella|IT", country: "IT", names: ["Biella"], guess: true },
  { key: "cuneo|IT", country: "IT", names: ["Cuneo"], guess: true },
  { key: "novara|IT", country: "IT", names: ["Novara"], guess: true },
  { key: "verbania|IT", country: "IT", names: ["Verbania"], guess: true },
  { key: "vercelli|IT", country: "IT", names: ["Vercelli"], guess: true },
  { key: "aosta|IT", country: "IT", names: ["Aosta"], guess: true },
  { key: "bergamo|IT", country: "IT", names: ["Bergamo"], guess: true },
  { key: "brescia|IT", country: "IT", names: ["Brescia"], guess: true },
  { key: "como|IT", country: "IT", names: ["Como"], capitalOnly: true, guess: true },
  { key: "cremona|IT", country: "IT", names: ["Cremona"], guess: true },
  { key: "lecco|IT", country: "IT", names: ["Lecco"], guess: true },
  { key: "lodi|IT", country: "IT", names: ["Lodi"], guess: true },
  { key: "mantua|IT", country: "IT", names: ["Mantua", "Mantova"], guess: true },
  { key: "monza|IT", country: "IT", names: ["Monza"], guess: true },
  { key: "pavia|IT", country: "IT", names: ["Pavia"], guess: true },
  { key: "sondrio|IT", country: "IT", names: ["Sondrio"], guess: true },
  { key: "varese|IT", country: "IT", names: ["Varese"], guess: true },
  { key: "trento|IT", country: "IT", names: ["Trento"], guess: true },
  { key: "bolzano|IT", country: "IT", names: ["Bolzano", "Bozen"], guess: true },
  { key: "venice|IT", country: "IT", names: ["Venice", "Venezia"], guess: true },
  { key: "belluno|IT", country: "IT", names: ["Belluno"], guess: true },
  { key: "rovigo|IT", country: "IT", names: ["Rovigo"], guess: true },
  { key: "treviso|IT", country: "IT", names: ["Treviso"], guess: true },
  { key: "verona|IT", country: "IT", names: ["Verona"], guess: true },
  { key: "vicenza|IT", country: "IT", names: ["Vicenza"], guess: true },
  { key: "trieste|IT", country: "IT", names: ["Trieste"], guess: true },
  { key: "gorizia|IT", country: "IT", names: ["Gorizia"], guess: true },
  { key: "pordenone|IT", country: "IT", names: ["Pordenone"], guess: true },
  { key: "udine|IT", country: "IT", names: ["Udine"], guess: true },
  { key: "imperia|IT", country: "IT", names: ["Imperia"], guess: true },
  { key: "la spezia|IT", country: "IT", names: ["La Spezia"], guess: true },
  { key: "savona|IT", country: "IT", names: ["Savona"], guess: true },
  { key: "ferrara|IT", country: "IT", names: ["Ferrara"], guess: true },
  { key: "forli|IT", country: "IT", names: ["Forlì"], guess: true },
  { key: "modena|IT", country: "IT", names: ["Modena"], guess: true },
  { key: "parma|IT", country: "IT", names: ["Parma"], guess: true },
  { key: "piacenza|IT", country: "IT", names: ["Piacenza"], guess: true },
  { key: "ravenna|IT", country: "IT", names: ["Ravenna"], guess: true },
  {
    key: "reggio emilia|IT",
    country: "IT",
    names: ["Reggio Emilia", "Reggio nell'Emilia"],
    guess: true,
  },
  { key: "rimini|IT", country: "IT", names: ["Rimini"], guess: true },
  { key: "arezzo|IT", country: "IT", names: ["Arezzo"], guess: true },
  { key: "grosseto|IT", country: "IT", names: ["Grosseto"], guess: true },
  { key: "livorno|IT", country: "IT", names: ["Livorno"], guess: true },
  { key: "lucca|IT", country: "IT", names: ["Lucca"], guess: true },
  { key: "massa|IT", country: "IT", names: ["Massa"], capitalOnly: true, guess: true },
  { key: "pistoia|IT", country: "IT", names: ["Pistoia"], guess: true },
  { key: "prato|IT", country: "IT", names: ["Prato"], capitalOnly: true, guess: true },
  { key: "siena|IT", country: "IT", names: ["Siena"], guess: true },
  { key: "perugia|IT", country: "IT", names: ["Perugia"], guess: true },
  { key: "terni|IT", country: "IT", names: ["Terni"], guess: true },
  { key: "ancona|IT", country: "IT", names: ["Ancona"], guess: true },
  { key: "ascoli piceno|IT", country: "IT", names: ["Ascoli Piceno"], guess: true },
  { key: "fermo|IT", country: "IT", names: ["Fermo"], guess: true },
  { key: "macerata|IT", country: "IT", names: ["Macerata"], guess: true },
  { key: "pesaro|IT", country: "IT", names: ["Pesaro"], guess: true },
  { key: "frosinone|IT", country: "IT", names: ["Frosinone"], guess: true },
  { key: "rieti|IT", country: "IT", names: ["Rieti"], guess: true },
  { key: "viterbo|IT", country: "IT", names: ["Viterbo"], guess: true },
  { key: "l'aquila|IT", country: "IT", names: ["L'Aquila"], guess: true },
  { key: "chieti|IT", country: "IT", names: ["Chieti"], guess: true },
  { key: "pescara|IT", country: "IT", names: ["Pescara"], guess: true },
  { key: "teramo|IT", country: "IT", names: ["Teramo"], guess: true },
  { key: "campobasso|IT", country: "IT", names: ["Campobasso"], guess: true },
  { key: "isernia|IT", country: "IT", names: ["Isernia"], guess: true },
  { key: "avellino|IT", country: "IT", names: ["Avellino"], guess: true },
  { key: "benevento|IT", country: "IT", names: ["Benevento"], guess: true },
  { key: "caserta|IT", country: "IT", names: ["Caserta"], guess: true },
  { key: "salerno|IT", country: "IT", names: ["Salerno"], guess: true },
  { key: "bari|IT", country: "IT", names: ["Bari"], guess: true },
  { key: "barletta|IT", country: "IT", names: ["Barletta"], guess: true },
  { key: "andria|IT", country: "IT", names: ["Andria"], guess: true },
  { key: "trani|IT", country: "IT", names: ["Trani"], guess: true },
  { key: "brindisi|IT", country: "IT", names: ["Brindisi"], guess: true },
  { key: "foggia|IT", country: "IT", names: ["Foggia"], guess: true },
  { key: "lecce|IT", country: "IT", names: ["Lecce"], guess: true },
  { key: "taranto|IT", country: "IT", names: ["Taranto"], guess: true },
  { key: "potenza|IT", country: "IT", names: ["Potenza"], guess: true },
  { key: "matera|IT", country: "IT", names: ["Matera"], guess: true },
  { key: "catanzaro|IT", country: "IT", names: ["Catanzaro"], guess: true },
  { key: "cosenza|IT", country: "IT", names: ["Cosenza"], guess: true },
  { key: "crotone|IT", country: "IT", names: ["Crotone"], guess: true },
  {
    key: "reggio calabria|IT",
    country: "IT",
    names: ["Reggio Calabria", "Reggio di Calabria"],
    guess: true,
  },
  { key: "vibo valentia|IT", country: "IT", names: ["Vibo Valentia"], guess: true },
  { key: "palermo|IT", country: "IT", names: ["Palermo"], guess: true },
  { key: "agrigento|IT", country: "IT", names: ["Agrigento"], guess: true },
  { key: "caltanissetta|IT", country: "IT", names: ["Caltanissetta"], guess: true },
  { key: "enna|IT", country: "IT", names: ["Enna"], guess: true },
  { key: "messina|IT", country: "IT", names: ["Messina"], guess: true },
  { key: "ragusa|IT", country: "IT", names: ["Ragusa"], guess: true },
  { key: "siracusa|IT", country: "IT", names: ["Siracusa"], guess: true },
  { key: "trapani|IT", country: "IT", names: ["Trapani"], guess: true },
  { key: "cagliari|IT", country: "IT", names: ["Cagliari"], guess: true },
  { key: "nuoro|IT", country: "IT", names: ["Nuoro"], guess: true },
  { key: "oristano|IT", country: "IT", names: ["Oristano"], guess: true },
  { key: "sassari|IT", country: "IT", names: ["Sassari"], guess: true },
  // Spain
  { key: "madrid|ES", country: "ES", names: ["Madrid"] },
  { key: "barcelona|ES", country: "ES", names: ["Barcelona"] },
  { key: "valencia|ES", country: "ES", names: ["Valencia"] },
  { key: "seville|ES", country: "ES", names: ["Seville", "Sevilla"] },
  { key: "malaga|ES", country: "ES", names: ["Málaga"] },
  { key: "bilbao|ES", country: "ES", names: ["Bilbao"] },
  { key: "zaragoza|ES", country: "ES", names: ["Zaragoza", "Saragossa"] },
  { key: "alicante|ES", country: "ES", names: ["Alicante", "Alacant"] },
  { key: "palma|ES", country: "ES", names: ["Palma", "Palma de Mallorca"] },
  { key: "las palmas|ES", country: "ES", names: ["Las Palmas", "Las Palmas de Gran Canaria"] },
  { key: "granada|ES", country: "ES", names: ["Granada"] },
  { key: "san sebastian|ES", country: "ES", names: ["San Sebastián", "Donostia"] },
  { key: "santiago de compostela|ES", country: "ES", names: ["Santiago de Compostela"] },
  // Portugal
  { key: "lisbon|PT", country: "PT", names: ["Lisbon", "Lisboa"] },
  { key: "porto|PT", country: "PT", names: ["Porto", "Oporto"] },
  { key: "braga|PT", country: "PT", names: ["Braga"] },
  { key: "coimbra|PT", country: "PT", names: ["Coimbra"] },
  { key: "aveiro|PT", country: "PT", names: ["Aveiro"] },
  // Malta
  { key: "valletta|MT", country: "MT", names: ["Valletta"] },
  { key: "sliema|MT", country: "MT", names: ["Sliema"] },
  { key: "st. julian's|MT", country: "MT", names: ["St. Julian's", "San Ġiljan"] },
  // Gibraltar
  { key: "gibraltar|GI", country: "GI", names: ["Gibraltar"] },
  // Monaco
  { key: "monaco|MC", country: "MC", names: ["Monaco"] },
  // Sweden
  { key: "stockholm|SE", country: "SE", names: ["Stockholm"] },
  { key: "gothenburg|SE", country: "SE", names: ["Gothenburg", "Göteborg"] },
  { key: "malmo|SE", country: "SE", names: ["Malmö"] },
  { key: "uppsala|SE", country: "SE", names: ["Uppsala"] },
  { key: "lund|SE", country: "SE", names: ["Lund"] },
  { key: "linkoping|SE", country: "SE", names: ["Linköping"] },
  { key: "umea|SE", country: "SE", names: ["Umeå"] },
  // Norway
  { key: "oslo|NO", country: "NO", names: ["Oslo"] },
  { key: "bergen|NO", country: "NO", names: ["Bergen"] },
  { key: "trondheim|NO", country: "NO", names: ["Trondheim"] },
  { key: "stavanger|NO", country: "NO", names: ["Stavanger"] },
  // Denmark
  { key: "copenhagen|DK", country: "DK", names: ["Copenhagen", "København"] },
  { key: "aarhus|DK", country: "DK", names: ["Aarhus", "Århus"] },
  { key: "odense|DK", country: "DK", names: ["Odense"] },
  { key: "aalborg|DK", country: "DK", names: ["Aalborg"] },
  // Finland
  { key: "helsinki|FI", country: "FI", names: ["Helsinki", "Helsingfors"] },
  { key: "espoo|FI", country: "FI", names: ["Espoo"] },
  { key: "tampere|FI", country: "FI", names: ["Tampere"] },
  { key: "oulu|FI", country: "FI", names: ["Oulu"] },
  { key: "turku|FI", country: "FI", names: ["Turku"] },
  // Iceland
  { key: "reykjavik|IS", country: "IS", names: ["Reykjavík"] },
  // Estonia
  { key: "tallinn|EE", country: "EE", names: ["Tallinn"] },
  { key: "tartu|EE", country: "EE", names: ["Tartu"] },
  // Latvia
  { key: "riga|LV", country: "LV", names: ["Riga"] },
  // Lithuania
  { key: "vilnius|LT", country: "LT", names: ["Vilnius"] },
  { key: "kaunas|LT", country: "LT", names: ["Kaunas"] },
  { key: "klaipeda|LT", country: "LT", names: ["Klaipėda"] },
  // Poland
  { key: "warsaw|PL", country: "PL", names: ["Warsaw", "Warszawa"] },
  { key: "krakow|PL", country: "PL", names: ["Kraków", "Cracow"] },
  { key: "wroclaw|PL", country: "PL", names: ["Wrocław"] },
  { key: "gdansk|PL", country: "PL", names: ["Gdańsk"] },
  { key: "poznan|PL", country: "PL", names: ["Poznań"] },
  { key: "lodz|PL", country: "PL", names: ["Łódź"] },
  { key: "katowice|PL", country: "PL", names: ["Katowice"] },
  { key: "gdynia|PL", country: "PL", names: ["Gdynia"] },
  { key: "szczecin|PL", country: "PL", names: ["Szczecin"] },
  { key: "lublin|PL", country: "PL", names: ["Lublin"] },
  // Czechia
  { key: "prague|CZ", country: "CZ", names: ["Prague", "Praha"] },
  { key: "brno|CZ", country: "CZ", names: ["Brno"] },
  { key: "ostrava|CZ", country: "CZ", names: ["Ostrava"] },
  // Slovakia
  { key: "bratislava|SK", country: "SK", names: ["Bratislava"] },
  { key: "kosice|SK", country: "SK", names: ["Košice"] },
  // Hungary
  { key: "budapest|HU", country: "HU", names: ["Budapest"] },
  { key: "debrecen|HU", country: "HU", names: ["Debrecen"] },
  // Romania
  { key: "bucharest|RO", country: "RO", names: ["Bucharest", "București"] },
  { key: "cluj-napoca|RO", country: "RO", names: ["Cluj-Napoca", "Cluj"] },
  { key: "iasi|RO", country: "RO", names: ["Iași"] },
  { key: "timisoara|RO", country: "RO", names: ["Timișoara"] },
  { key: "brasov|RO", country: "RO", names: ["Brașov"] },
  { key: "sibiu|RO", country: "RO", names: ["Sibiu"] },
  // Moldova
  { key: "chisinau|MD", country: "MD", names: ["Chișinău", "Kishinev", "Кишинёв"] },
  // Bulgaria
  { key: "sofia|BG", country: "BG", names: ["Sofia", "София"] },
  { key: "plovdiv|BG", country: "BG", names: ["Plovdiv", "Пловдив"] },
  { key: "varna|BG", country: "BG", names: ["Varna", "Варна"] },
  // Greece
  { key: "athens|GR", country: "GR", names: ["Athens", "Αθήνα"] },
  { key: "thessaloniki|GR", country: "GR", names: ["Thessaloniki", "Θεσσαλονίκη"] },
  // Croatia
  { key: "zagreb|HR", country: "HR", names: ["Zagreb"] },
  { key: "rijeka|HR", country: "HR", names: ["Rijeka"] },
  // Slovenia
  { key: "ljubljana|SI", country: "SI", names: ["Ljubljana"] },
  // Serbia
  { key: "belgrade|RS", country: "RS", names: ["Belgrade", "Beograd", "Београд"] },
  { key: "novi sad|RS", country: "RS", names: ["Novi Sad", "Нови Сад"] },
  // Bosnia & Herzegovina
  { key: "sarajevo|BA", country: "BA", names: ["Sarajevo"] },
  // Montenegro
  { key: "podgorica|ME", country: "ME", names: ["Podgorica"] },
  // North Macedonia
  { key: "skopje|MK", country: "MK", names: ["Skopje", "Скопје"] },
  // Albania
  { key: "tirana|AL", country: "AL", names: ["Tirana", "Tiranë"] },
  // Ukraine
  { key: "kyiv|UA", country: "UA", names: ["Kyiv", "Київ", "Kiev", "Киев"] },
  { key: "kharkiv|UA", country: "UA", names: ["Kharkiv", "Харків", "Kharkov", "Харьков"] },
  { key: "lviv|UA", country: "UA", names: ["Lviv", "Львів", "Львов"] },
  { key: "odesa|UA", country: "UA", names: ["Odesa", "Одеса", "Odessa", "Одесса"] },
  { key: "dnipro|UA", country: "UA", names: ["Dnipro", "Дніпро", "Dnipropetrovsk"] },
  { key: "vinnytsia|UA", country: "UA", names: ["Vinnytsia", "Вінниця"] },
  { key: "ivano-frankivsk|UA", country: "UA", names: ["Ivano-Frankivsk", "Івано-Франківськ"] },
  // Belarus
  { key: "minsk|BY", country: "BY", names: ["Minsk", "Мінск", "Минск"] },

  // ——— Africa ———
  // Egypt
  { key: "cairo|EG", country: "EG", names: ["Cairo", "القاهرة"] },
  { key: "alexandria|EG", country: "EG", names: ["Alexandria", "الإسكندرية"] },
  { key: "giza|EG", country: "EG", names: ["Giza", "الجيزة"] },
  // Morocco
  { key: "casablanca|MA", country: "MA", names: ["Casablanca", "الدار البيضاء"] },
  { key: "rabat|MA", country: "MA", names: ["Rabat", "الرباط"] },
  { key: "marrakesh|MA", country: "MA", names: ["Marrakesh", "مراكش", "Marrakech"] },
  { key: "tangier|MA", country: "MA", names: ["Tangier", "طنجة", "Tanger"] },
  // Algeria
  { key: "algiers|DZ", country: "DZ", names: ["Algiers", "Alger"] },
  { key: "oran|DZ", country: "DZ", names: ["Oran"] },
  // Tunisia
  { key: "tunis|TN", country: "TN", names: ["Tunis"] },
  { key: "sfax|TN", country: "TN", names: ["Sfax"] },
  { key: "sousse|TN", country: "TN", names: ["Sousse"] },
  // Sudan
  { key: "khartoum|SD", country: "SD", names: ["Khartoum"] },
  // Nigeria
  { key: "lagos|NG", country: "NG", names: ["Lagos"] },
  { key: "abuja|NG", country: "NG", names: ["Abuja"] },
  { key: "port harcourt|NG", country: "NG", names: ["Port Harcourt"] },
  { key: "ibadan|NG", country: "NG", names: ["Ibadan"] },
  { key: "kano|NG", country: "NG", names: ["Kano"] },
  { key: "enugu|NG", country: "NG", names: ["Enugu"] },
  // Ghana
  { key: "accra|GH", country: "GH", names: ["Accra"] },
  { key: "kumasi|GH", country: "GH", names: ["Kumasi"] },
  // Senegal
  { key: "dakar|SN", country: "SN", names: ["Dakar"] },
  // Côte d’Ivoire
  { key: "abidjan|CI", country: "CI", names: ["Abidjan"] },
  // Benin
  { key: "cotonou|BJ", country: "BJ", names: ["Cotonou"] },
  // Togo
  { key: "lome|TG", country: "TG", names: ["Lomé"] },
  // Cameroon
  { key: "douala|CM", country: "CM", names: ["Douala"] },
  { key: "yaounde|CM", country: "CM", names: ["Yaoundé"] },
  // Congo - Kinshasa
  { key: "kinshasa|CD", country: "CD", names: ["Kinshasa"] },
  // Kenya
  { key: "nairobi|KE", country: "KE", names: ["Nairobi"] },
  { key: "mombasa|KE", country: "KE", names: ["Mombasa"] },
  { key: "kisumu|KE", country: "KE", names: ["Kisumu"] },
  // Uganda
  { key: "kampala|UG", country: "UG", names: ["Kampala"] },
  // Rwanda
  { key: "kigali|RW", country: "RW", names: ["Kigali"] },
  // Tanzania
  { key: "dar es salaam|TZ", country: "TZ", names: ["Dar es Salaam"] },
  { key: "arusha|TZ", country: "TZ", names: ["Arusha"] },
  // Ethiopia
  { key: "addis ababa|ET", country: "ET", names: ["Addis Ababa"] },
  // Angola
  { key: "luanda|AO", country: "AO", names: ["Luanda"] },
  // Zambia
  { key: "lusaka|ZM", country: "ZM", names: ["Lusaka"] },
  // Zimbabwe
  { key: "harare|ZW", country: "ZW", names: ["Harare"] },
  // Mozambique
  { key: "maputo|MZ", country: "MZ", names: ["Maputo"] },
  // Madagascar
  { key: "antananarivo|MG", country: "MG", names: ["Antananarivo"] },
  // Mauritius
  { key: "port louis|MU", country: "MU", names: ["Port Louis"] },
  { key: "ebene|MU", country: "MU", names: ["Ebene"] },
  // Botswana
  { key: "gaborone|BW", country: "BW", names: ["Gaborone"] },
  // Namibia
  { key: "windhoek|NA", country: "NA", names: ["Windhoek"] },
  // South Africa
  { key: "cape town|ZA", country: "ZA", names: ["Cape Town", "Kaapstad"] },
  { key: "johannesburg|ZA", country: "ZA", names: ["Johannesburg", "Joburg", "Jozi"] },
  { key: "pretoria|ZA", country: "ZA", names: ["Pretoria", "Tshwane"] },
  { key: "durban|ZA", country: "ZA", names: ["Durban"] },
  { key: "gqeberha|ZA", country: "ZA", names: ["Gqeberha", "Port Elizabeth"] },
  { key: "stellenbosch|ZA", country: "ZA", names: ["Stellenbosch"] },
  { key: "sandton|ZA", country: "ZA", names: ["Sandton"] },
  { key: "centurion|ZA", country: "ZA", names: ["Centurion"] },
  { key: "bloemfontein|ZA", country: "ZA", names: ["Bloemfontein"] },

  // ——— North America, Central America and the Caribbean ———
  // United States
  { key: "new york|US", country: "US", names: ["New York", "New York City"] },
  { key: "san francisco|US", country: "US", names: ["San Francisco"] },
  { key: "san jose|US", country: "US", names: ["San Jose"] },
  { key: "los angeles|US", country: "US", names: ["Los Angeles"] },
  { key: "seattle|US", country: "US", names: ["Seattle"] },
  { key: "austin|US", country: "US", names: ["Austin"] },
  { key: "boston|US", country: "US", names: ["Boston"] },
  { key: "chicago|US", country: "US", names: ["Chicago"] },
  { key: "washington, d.c.|US", country: "US", names: ["Washington, D.C.", "Washington DC"] },
  { key: "atlanta|US", country: "US", names: ["Atlanta"] },
  { key: "denver|US", country: "US", names: ["Denver"] },
  { key: "dallas|US", country: "US", names: ["Dallas"] },
  { key: "houston|US", country: "US", names: ["Houston"] },
  { key: "miami|US", country: "US", names: ["Miami"] },
  { key: "philadelphia|US", country: "US", names: ["Philadelphia"] },
  { key: "phoenix|US", country: "US", names: ["Phoenix"] },
  { key: "san diego|US", country: "US", names: ["San Diego"] },
  { key: "portland|US", country: "US", names: ["Portland"] },
  { key: "pittsburgh|US", country: "US", names: ["Pittsburgh"] },
  { key: "raleigh|US", country: "US", names: ["Raleigh"] },
  { key: "charlotte|US", country: "US", names: ["Charlotte"] },
  { key: "nashville|US", country: "US", names: ["Nashville"] },
  { key: "minneapolis|US", country: "US", names: ["Minneapolis"] },
  { key: "detroit|US", country: "US", names: ["Detroit"] },
  { key: "salt lake city|US", country: "US", names: ["Salt Lake City"] },
  { key: "columbus|US", country: "US", names: ["Columbus"] },
  { key: "cincinnati|US", country: "US", names: ["Cincinnati"] },
  { key: "cleveland|US", country: "US", names: ["Cleveland"] },
  { key: "st. louis|US", country: "US", names: ["St. Louis", "Saint Louis"] },
  { key: "kansas city|US", country: "US", names: ["Kansas City"] },
  { key: "indianapolis|US", country: "US", names: ["Indianapolis"] },
  { key: "milwaukee|US", country: "US", names: ["Milwaukee"] },
  { key: "baltimore|US", country: "US", names: ["Baltimore"] },
  { key: "tampa|US", country: "US", names: ["Tampa"] },
  { key: "orlando|US", country: "US", names: ["Orlando"] },
  { key: "jacksonville|US", country: "US", names: ["Jacksonville"] },
  { key: "sacramento|US", country: "US", names: ["Sacramento"] },
  { key: "las vegas|US", country: "US", names: ["Las Vegas"] },
  { key: "albuquerque|US", country: "US", names: ["Albuquerque"] },
  { key: "boise|US", country: "US", names: ["Boise"] },
  { key: "omaha|US", country: "US", names: ["Omaha"] },
  { key: "madison|US", country: "US", names: ["Madison"] },
  { key: "ann arbor|US", country: "US", names: ["Ann Arbor"] },
  { key: "boulder|US", country: "US", names: ["Boulder"] },
  { key: "palo alto|US", country: "US", names: ["Palo Alto"] },
  { key: "mountain view|US", country: "US", names: ["Mountain View"] },
  { key: "sunnyvale|US", country: "US", names: ["Sunnyvale"] },
  { key: "santa clara|US", country: "US", names: ["Santa Clara"] },
  { key: "menlo park|US", country: "US", names: ["Menlo Park"] },
  { key: "cupertino|US", country: "US", names: ["Cupertino"] },
  { key: "redwood city|US", country: "US", names: ["Redwood City"] },
  { key: "san mateo|US", country: "US", names: ["San Mateo"] },
  { key: "fremont|US", country: "US", names: ["Fremont"] },
  { key: "oakland|US", country: "US", names: ["Oakland"] },
  { key: "berkeley|US", country: "US", names: ["Berkeley"] },
  { key: "irvine|US", country: "US", names: ["Irvine"] },
  { key: "santa monica|US", country: "US", names: ["Santa Monica"] },
  { key: "pasadena|US", country: "US", names: ["Pasadena"] },
  { key: "redmond|US", country: "US", names: ["Redmond"] },
  { key: "bellevue|US", country: "US", names: ["Bellevue"] },
  { key: "kirkland|US", country: "US", names: ["Kirkland"] },
  { key: "cambridge|US", country: "US", names: ["Cambridge"] },
  { key: "arlington|US", country: "US", names: ["Arlington"] },
  { key: "alexandria|US", country: "US", names: ["Alexandria"] },
  { key: "reston|US", country: "US", names: ["Reston"] },
  { key: "herndon|US", country: "US", names: ["Herndon"] },
  { key: "mclean|US", country: "US", names: ["McLean"] },
  { key: "plano|US", country: "US", names: ["Plano"] },
  { key: "irving|US", country: "US", names: ["Irving"] },
  { key: "fort worth|US", country: "US", names: ["Fort Worth"] },
  { key: "san antonio|US", country: "US", names: ["San Antonio"] },
  { key: "new orleans|US", country: "US", names: ["New Orleans"] },
  { key: "louisville|US", country: "US", names: ["Louisville"] },
  { key: "huntsville|US", country: "US", names: ["Huntsville"] },
  { key: "hartford|US", country: "US", names: ["Hartford"] },
  { key: "stamford|US", country: "US", names: ["Stamford"] },
  { key: "jersey city|US", country: "US", names: ["Jersey City"] },
  { key: "princeton|US", country: "US", names: ["Princeton"] },
  { key: "scottsdale|US", country: "US", names: ["Scottsdale"] },
  { key: "honolulu|US", country: "US", names: ["Honolulu"] },
  { key: "oklahoma city|US", country: "US", names: ["Oklahoma City"] },
  { key: "lehi|US", country: "US", names: ["Lehi"] },
  { key: "provo|US", country: "US", names: ["Provo"] },
  { key: "verona|US", country: "US", names: ["Verona"] },
  { key: "parma|US", country: "US", names: ["Parma"] },
  { key: "lodi|US", country: "US", names: ["Lodi"] },
  { key: "venice|US", country: "US", names: ["Venice"] },
  // Canada
  { key: "toronto|CA", country: "CA", names: ["Toronto"] },
  { key: "montreal|CA", country: "CA", names: ["Montreal"] },
  { key: "vancouver|CA", country: "CA", names: ["Vancouver"] },
  { key: "ottawa|CA", country: "CA", names: ["Ottawa"] },
  { key: "calgary|CA", country: "CA", names: ["Calgary"] },
  { key: "edmonton|CA", country: "CA", names: ["Edmonton"] },
  { key: "waterloo|CA", country: "CA", names: ["Waterloo"] },
  { key: "kitchener|CA", country: "CA", names: ["Kitchener"] },
  { key: "winnipeg|CA", country: "CA", names: ["Winnipeg"] },
  { key: "halifax|CA", country: "CA", names: ["Halifax"] },
  { key: "quebec city|CA", country: "CA", names: ["Quebec City"] },
  { key: "mississauga|CA", country: "CA", names: ["Mississauga"] },
  { key: "markham|CA", country: "CA", names: ["Markham"] },
  { key: "burnaby|CA", country: "CA", names: ["Burnaby"] },
  { key: "saskatoon|CA", country: "CA", names: ["Saskatoon"] },
  { key: "regina|CA", country: "CA", names: ["Regina"] },
  { key: "gatineau|CA", country: "CA", names: ["Gatineau"] },
  { key: "kingston|CA", country: "CA", names: ["Kingston"] },
  { key: "victoria|CA", country: "CA", names: ["Victoria"] },
  { key: "brampton|CA", country: "CA", names: ["Brampton"] },
  { key: "oakville|CA", country: "CA", names: ["Oakville"] },
  { key: "fredericton|CA", country: "CA", names: ["Fredericton"] },
  // Mexico
  { key: "mexico city|MX", country: "MX", names: ["Mexico City", "Ciudad de México", "CDMX"] },
  { key: "guadalajara|MX", country: "MX", names: ["Guadalajara"] },
  { key: "monterrey|MX", country: "MX", names: ["Monterrey"] },
  { key: "queretaro|MX", country: "MX", names: ["Querétaro", "Santiago de Querétaro"] },
  { key: "puebla|MX", country: "MX", names: ["Puebla"] },
  { key: "tijuana|MX", country: "MX", names: ["Tijuana"] },
  { key: "aguascalientes|MX", country: "MX", names: ["Aguascalientes"] },
  { key: "hermosillo|MX", country: "MX", names: ["Hermosillo"] },
  { key: "saltillo|MX", country: "MX", names: ["Saltillo"] },
  { key: "san luis potosi|MX", country: "MX", names: ["San Luis Potosí"] },
  { key: "cancun|MX", country: "MX", names: ["Cancún"] },
  { key: "toluca|MX", country: "MX", names: ["Toluca"] },
  { key: "morelia|MX", country: "MX", names: ["Morelia"] },
  { key: "mexicali|MX", country: "MX", names: ["Mexicali"] },
  // Guatemala
  { key: "guatemala city|GT", country: "GT", names: ["Guatemala City", "Ciudad de Guatemala"] },
  // El Salvador
  { key: "san salvador|SV", country: "SV", names: ["San Salvador"] },
  // Honduras
  { key: "tegucigalpa|HN", country: "HN", names: ["Tegucigalpa"] },
  { key: "san pedro sula|HN", country: "HN", names: ["San Pedro Sula"] },
  // Nicaragua
  { key: "managua|NI", country: "NI", names: ["Managua"] },
  // Costa Rica
  { key: "san jose|CR", country: "CR", names: ["San José"] },
  { key: "heredia|CR", country: "CR", names: ["Heredia"] },
  // Panama
  { key: "panama city|PA", country: "PA", names: ["Panama City", "Ciudad de Panamá"] },
  // Belize
  { key: "belize city|BZ", country: "BZ", names: ["Belize City"] },
  // Jamaica
  { key: "kingston|JM", country: "JM", names: ["Kingston"] },
  // Dominican Republic
  { key: "santo domingo|DO", country: "DO", names: ["Santo Domingo"] },
  { key: "santiago de los caballeros|DO", country: "DO", names: ["Santiago de los Caballeros"] },
  // Cuba
  { key: "havana|CU", country: "CU", names: ["Havana", "La Habana"] },
  // Haiti
  { key: "port-au-prince|HT", country: "HT", names: ["Port-au-Prince"] },
  // Trinidad & Tobago
  { key: "port of spain|TT", country: "TT", names: ["Port of Spain"] },
  // Barbados
  { key: "bridgetown|BB", country: "BB", names: ["Bridgetown"] },

  // ——— South America ———
  // Brazil
  { key: "sao paulo|BR", country: "BR", names: ["São Paulo"] },
  { key: "rio de janeiro|BR", country: "BR", names: ["Rio de Janeiro"] },
  { key: "belo horizonte|BR", country: "BR", names: ["Belo Horizonte"] },
  // Plano Piloto is Brasília's planned centre; the name keeps "Plano" (a US city) from reading alone.
  { key: "brasilia|BR", country: "BR", names: ["Brasília", "Plano Piloto"] },
  { key: "curitiba|BR", country: "BR", names: ["Curitiba"] },
  { key: "porto alegre|BR", country: "BR", names: ["Porto Alegre"] },
  { key: "recife|BR", country: "BR", names: ["Recife"] },
  { key: "florianopolis|BR", country: "BR", names: ["Florianópolis", "Floripa"] },
  { key: "campinas|BR", country: "BR", names: ["Campinas"] },
  { key: "fortaleza|BR", country: "BR", names: ["Fortaleza"] },
  { key: "goiania|BR", country: "BR", names: ["Goiânia"] },
  { key: "manaus|BR", country: "BR", names: ["Manaus"] },
  { key: "sao jose dos campos|BR", country: "BR", names: ["São José dos Campos"] },
  { key: "ribeirao preto|BR", country: "BR", names: ["Ribeirão Preto"] },
  { key: "joinville|BR", country: "BR", names: ["Joinville"] },
  { key: "blumenau|BR", country: "BR", names: ["Blumenau"] },
  // Argentina
  { key: "buenos aires|AR", country: "AR", names: ["Buenos Aires", "CABA"] },
  { key: "cordoba|AR", country: "AR", names: ["Córdoba"] },
  { key: "rosario|AR", country: "AR", names: ["Rosario"] },
  { key: "mendoza|AR", country: "AR", names: ["Mendoza"] },
  { key: "la plata|AR", country: "AR", names: ["La Plata"] },
  { key: "mar del plata|AR", country: "AR", names: ["Mar del Plata"] },
  // Colombia
  { key: "bogota|CO", country: "CO", names: ["Bogotá"] },
  { key: "medellin|CO", country: "CO", names: ["Medellín"] },
  { key: "cali|CO", country: "CO", names: ["Cali"] },
  { key: "barranquilla|CO", country: "CO", names: ["Barranquilla"] },
  { key: "bucaramanga|CO", country: "CO", names: ["Bucaramanga"] },
  { key: "pereira|CO", country: "CO", names: ["Pereira"] },
  // Chile
  { key: "santiago|CL", country: "CL", names: ["Santiago"] },
  { key: "valparaiso|CL", country: "CL", names: ["Valparaíso"] },
  { key: "concepcion|CL", country: "CL", names: ["Concepción"] },
  { key: "vina del mar|CL", country: "CL", names: ["Viña del Mar"] },
  // Peru
  { key: "lima|PE", country: "PE", names: ["Lima"] },
  { key: "arequipa|PE", country: "PE", names: ["Arequipa"] },
  { key: "trujillo|PE", country: "PE", names: ["Trujillo"] },
  // Uruguay
  { key: "montevideo|UY", country: "UY", names: ["Montevideo"] },
  // Ecuador
  { key: "quito|EC", country: "EC", names: ["Quito"] },
  { key: "guayaquil|EC", country: "EC", names: ["Guayaquil"] },
  // Venezuela
  { key: "caracas|VE", country: "VE", names: ["Caracas"] },
  { key: "maracaibo|VE", country: "VE", names: ["Maracaibo"] },
  // Bolivia
  { key: "la paz|BO", country: "BO", names: ["La Paz"] },
  { key: "santa cruz de la sierra|BO", country: "BO", names: ["Santa Cruz de la Sierra"] },
  { key: "cochabamba|BO", country: "BO", names: ["Cochabamba"] },
  // Paraguay
  { key: "asuncion|PY", country: "PY", names: ["Asunción"] },

  // ——— Oceania ———
  // Australia
  { key: "sydney|AU", country: "AU", names: ["Sydney"] },
  { key: "melbourne|AU", country: "AU", names: ["Melbourne"] },
  { key: "brisbane|AU", country: "AU", names: ["Brisbane"] },
  { key: "perth|AU", country: "AU", names: ["Perth"] },
  { key: "adelaide|AU", country: "AU", names: ["Adelaide"] },
  { key: "canberra|AU", country: "AU", names: ["Canberra"] },
  { key: "hobart|AU", country: "AU", names: ["Hobart"] },
  { key: "darwin|AU", country: "AU", names: ["Darwin"] },
  { key: "gold coast|AU", country: "AU", names: ["Gold Coast"] },
  { key: "newcastle|AU", country: "AU", names: ["Newcastle"] },
  { key: "wollongong|AU", country: "AU", names: ["Wollongong"] },
  { key: "geelong|AU", country: "AU", names: ["Geelong"] },
  { key: "parramatta|AU", country: "AU", names: ["Parramatta"] },
  // New Zealand
  { key: "auckland|NZ", country: "NZ", names: ["Auckland"] },
  { key: "wellington|NZ", country: "NZ", names: ["Wellington"] },
  { key: "christchurch|NZ", country: "NZ", names: ["Christchurch"] },
  { key: "dunedin|NZ", country: "NZ", names: ["Dunedin"] },
  // Fiji
  { key: "suva|FJ", country: "FJ", names: ["Suva"] },
  // Papua New Guinea
  { key: "port moresby|PG", country: "PG", names: ["Port Moresby"] },
];

let nameIndex: ReadonlyMap<string, readonly City[]> | undefined;

function buildNameIndex(): Map<string, City[]> {
  const index = new Map<string, City[]>();
  for (const city of CITIES) {
    for (const key of new Set(city.names.map(nameKey))) {
      index.set(key, [...(index.get(key) ?? []), city]);
    }
  }
  return index;
}

/**
 * Capitals codes job posts write for a city, → the city's key. A code that is also a country or
 * subdivision code (LA is Laos and Louisiana) reads as the city only when nothing but filler comes
 * before it in its part ("LA, CA", "Remote - LA"); anywhere else it stays a code ("New Orleans,
 * LA" is Louisiana). A code that is nothing else ("NYC", "SF") reads as the city wherever it is.
 */
export const CITY_CODES: Readonly<Record<string, string>> = {
  LA: "los angeles|US",
  NYC: "new york|US",
  SF: "san francisco|US",
  CHI: "chicago|US",
};

/**
 * Capitals codes for a city that usually mean something else ("SEA" is Southeast Asia), → the
 * city's key. They read as the city only when their part also names another city of the same
 * country, by name or code ("SF, SEA, NYC").
 */
export const CITY_CODES_BESIDE_A_CITY: Readonly<Record<string, string>> = {
  SEA: "seattle|US",
};

/**
 * Codes people write after a city for its own province or district, where the tables read the code
 * as another country's state or as a country ("Milano, MI", "Torino, TO", "Tijuana, BC"), → the
 * cities' keys. Read only for the places a user lists, never for a job's location. Of the cities
 * CITIES doesn't have, only Brazil's state capitals are here ("Belém, PA"). VR and LO mean nothing
 * else, but Verona and Lodi are in the US too. Codes the author wasn't sure of are left out.
 */
export const CODES_OF_CITIES_ABROAD: Readonly<Record<string, readonly string[]>> = {
  AG: ["agrigento|IT"],
  AL: ["alessandria|IT", "maceio|BR"],
  AN: ["ancona|IT"],
  AO: ["aosta|IT"],
  AP: ["ascoli piceno|IT", "macapa|BR"],
  AQ: ["l'aquila|IT"],
  AR: ["arezzo|IT"],
  AT: ["asti|IT"],
  AZ: ["abu dhabi|AE"],
  BA: [
    "bari|IT",
    "buenos aires|AR",
    "la plata|AR",
    "mar del plata|AR",
    "denpasar|ID",
    "salvador|BR",
  ],
  BC: ["tijuana|MX", "mexicali|MX"],
  BE: ["bern|CH"],
  BG: ["bergamo|IT"],
  BI: ["biella|IT", "bilbao|ES"],
  BJ: ["beijing|CN"],
  BL: ["belluno|IT"],
  BN: ["benevento|IT"],
  BO: ["bologna|IT"],
  BR: ["brindisi|IT"],
  BS: ["brescia|IT", "basel|CH"],
  BT: ["barletta|IT", "andria|IT", "trani|IT"],
  BV: ["brasov|RO"],
  BZ: ["bolzano|IT"],
  CA: ["cagliari|IT"],
  CE: ["caserta|IT"],
  CH: ["chieti|IT"],
  CL: ["caltanissetta|IT"],
  CN: ["cuneo|IT"],
  CO: ["como|IT"],
  CR: ["cremona|IT"],
  CT: ["catania|IT", "barcelona|ES"],
  CZ: ["catanzaro|IT"],
  DC: ["bogota|CO", "caracas|VE"],
  EC: ["gqeberha|ZA"],
  FI: ["florence|IT"],
  FJ: ["xiamen|CN"],
  FM: ["fermo|IT"],
  FR: ["frosinone|IT"],
  GD: ["shenzhen|CN", "guangzhou|CN", "zhuhai|CN"],
  GE: ["genoa|IT", "geneva|CH", "nijmegen|NL"],
  GO: ["gorizia|IT"],
  GP: ["johannesburg|ZA", "pretoria|ZA", "sandton|ZA", "centurion|ZA"],
  GR: ["grosseto|IT", "groningen|NL"],
  HB: ["wuhan|CN"],
  HN: ["changsha|CN"],
  IM: ["imperia|IT"],
  IS: ["isernia|IT", "iasi|RO", "islamabad|PK"],
  JK: ["jakarta|ID"],
  KL: ["kuala lumpur|MY"],
  KN: ["kano|NG"],
  KP: ["peshawar|PK"],
  KR: ["crotone|IT"],
  LA: ["lagos|NG"],
  LC: ["lecco|IT"],
  LI: ["livorno|IT"],
  LO: ["lodi|IT"],
  LU: ["lucca|IT", "lucerne|CH"],
  MA: ["malaga|ES", "sao luis|BR"],
  MB: ["monza|IT"],
  MC: ["macerata|IT"],
  MD: ["madrid|ES"],
  ME: ["messina|IT"],
  MI: ["milan|IT"],
  MN: ["mantua|IT"],
  MO: ["modena|IT"],
  MS: ["massa|IT", "campo grande|BR"],
  MT: ["matera|IT", "cuiaba|BR"],
  NA: ["naples|IT"],
  NB: ["eindhoven|NL", "veldhoven|NL"],
  NH: ["amsterdam|NL", "haarlem|NL"],
  NO: ["novara|IT"],
  NU: ["nuoro|IT"],
  OR: ["oristano|IT"],
  PA: ["palermo|IT", "belem|BR"],
  PB: ["lahore|PK", "rawalpindi|PK", "faisalabad|PK", "joao pessoa|BR"],
  PE: ["pescara|IT"],
  PG: ["perugia|IT"],
  PI: ["pisa|IT"],
  PN: ["pordenone|IT"],
  PR: ["parma|IT"],
  PT: ["pistoia|IT"],
  RE: ["reggio emilia|IT"],
  RI: ["rieti|IT", "port harcourt|NG"],
  RN: ["rimini|IT"],
  RO: ["rovigo|IT", "porto velho|BR"],
  SA: ["salerno|IT"],
  SB: ["sibiu|RO"],
  SC: ["chengdu|CN"],
  SD: ["karachi|PK", "qingdao|CN"],
  SE: ["seville|ES", "aracaju|BR"],
  SG: ["st. gallen|CH"],
  SH: ["sharjah|AE", "shanghai|CN"],
  SI: ["siena|IT"],
  SN: ["xi'an|CN"],
  SO: ["sondrio|IT"],
  SP: ["la spezia|IT"],
  SR: ["siracusa|IT"],
  SS: ["sassari|IT"],
  SV: ["savona|IT"],
  TJ: ["tianjin|CN"],
  TM: ["timisoara|RO"],
  TN: ["trento|IT"],
  TO: ["turin|IT", "palmas|BR"],
  TR: ["terni|IT"],
  TS: ["trieste|IT"],
  TV: ["treviso|IT"],
  UT: ["utrecht|NL"],
  VA: ["varese|IT"],
  VC: ["vercelli|IT"],
  VE: ["venice|IT"],
  VI: ["vicenza|IT"],
  VR: ["verona|IT"],
  VT: ["viterbo|IT"],
};

/**
 * Towns and districts that share a hub's name, by the city they are written with: in "San
 * Francisco, Córdoba, Argentina" the first is a town in the province of Córdoba, and in "Waterloo,
 * London, UK" a district. Only pairs the author is sure of, and that nobody would write for two
 * offices: "San Francisco, Buenos Aires, Argentina" is such a list, so it isn't here.
 */
export const HUB_NAMESAKES: Readonly<Record<string, readonly string[]>> = {
  "buenos aires|AR": ["Palermo"],
  "cordoba|AR": ["San Francisco"],
  "heredia|CR": ["San Francisco"],
  "london|GB": ["Victoria", "Waterloo"],
  "makati|PH": ["San Antonio"],
  "panama city|PA": ["San Francisco"],
  "pasig|PH": ["San Antonio"],
  "pretoria|ZA": ["Menlo Park"],
  "sydney|AU": ["Alexandria", "Liverpool", "Waterloo"],
  "valparaiso|CL": ["San Antonio"],
};

/** Every city one of whose names has this nameKey; built lazily; [] when none. */
export function citiesNamed(name: string): readonly City[] {
  nameIndex ??= buildNameIndex();
  return nameIndex.get(nameKey(name)) ?? [];
}
