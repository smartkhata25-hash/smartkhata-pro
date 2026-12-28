const { formatBusinessDate } = require("../utils/businessDate");

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const available = (value) => value === 0 || Boolean(String(value ?? "").trim());
const airportCities = { LHE: "Lahore", JED: "Jeddah", MED: "Madinah", ISB: "Islamabad", KHI: "Karachi" };
const airportLabel = (value) => {
  const text = String(value ?? "").trim();
  const master = /^([A-Z]{3})\s*·\s*(.+)$/.exec(text);
  if (master) return `${master[2]} (${master[1]})`;
  const code = /^[a-z]{3}$/i.test(text) ? text.toUpperCase() : "";
  return code && Object.hasOwn(airportCities, code) ? `${airportCities[code]} (${code})` : text;
};
const logo = (value, label) => /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z\d+/]+=*$/i.test(value || "")
  ? `<img src="${escape(value)}" alt="${label}">` : "";
const heading = (number, label) => `<h2><span>${number}</span><b>·</b>${label}</h2>`;
const cell = (value, className = "") => `<td class="${className}">${escape(value)}</td>`;
const table = (className, headers, rows) => `<table class="${className}"><thead><tr>${headers.map((title) =>
  `<th scope="col">${escape(title)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
const card = (label, value, className = "") => available(value)
  ? `<div class="card ${className}"><dt>${label}</dt><dd>${escape(value)}</dd></div>` : "";
const cards = (content) => content ? `<dl class="cards">${content}</dl>` : "";

const packageLabel = (pkg, index) => pkg.name && !/^umrah package$/i.test(pkg.name.trim())
  ? pkg.name : `Itinerary ${index + 1}`;

function supportFooter(packages) {
  const sections = packages.map((pkg, index) => {
    const settings = pkg.settings || {};
    const teams = [["makkah", "Makkah"], ["madinah", "Madinah"]].map(([key, city]) => {
      const contact = settings[key + "Contact"];
      const phones = (settings[key + "Phones"] || []).filter(available);
      return contact || phones.length ? `<div class="team"><h4>${city} Support Team</h4>
        ${phones.length ? `<ul>${phones.map((phone) => `<li>${escape(phone)}</li>`).join("")}</ul>` : ""}
        ${contact ? `<p>${escape(contact)}</p>` : ""}</div>` : "";
    }).join("");
    return teams ? `<div class="support-group">
      ${packages.length > 1 ? `<h3>${escape(packageLabel(pkg, index))}</h3>` : ""}
      <div class="teams">${teams}</div></div>` : "";
  }).join("");
  return sections ? `<footer>${sections}</footer>` : "";
}

function flightTables(flights) {
  if (!flights.length) return "";
  const panel = ({ title, rows }) => `<table class="flight ${/^Departure from KSA/i.test(title) ? "departure" : ""}"><thead><tr>
    <th colspan="2" scope="colgroup">${escape(title === "Legacy Flight Information" ? "Shared Flight Information" : title)}</th>
    </tr></thead><tbody>${rows.map(([label, value]) =>
      `<tr><th scope="row">${escape(label)}</th>${available(value)
        ? cell(label === "Departure From" || label === "Arrival To" ? airportLabel(value) : value)
        : cell("—", "empty-value")}</tr>`).join("")}</tbody></table>`;
  const pairs = [];
  for (let index = 0; index < flights.length; index += 2) {
    let pair = flights.slice(index, index + 2);
    if (/^Arrival in KSA/i.test(pair[0].title) && /^Departure from KSA/i.test(pair[1]?.title || "")) {
      const labels = new Set(pair.flatMap(({ rows }) => rows.map(([label]) => label)));
      const order = ["Airline", "Flight Number", "PNR", "Departure From", "Arrival To",
        "Departure Date / Time", "Arrival Date / Time", "Baggage"];
      const alignment = [...order.filter((label) => labels.delete(label)), ...labels];
      pair = pair.map((flight) => {
        const values = new Map(flight.rows);
        return { ...flight, rows: alignment.map((label) => [label, values.get(label)]) };
      });
    }
    pairs.push(`<div class="flight-pair">${pair.map(panel).join("")}</div>`);
  }
  return heading("01", "Travel Details") + pairs.join("");
}

function hotelTable(hotels) {
  if (!hotels.length) return "";
  return heading("02", "Hotel Accommodation") + table("hotels",
    ["City", "Hotel Name", "Check In", "Check Out", "Nights", "Room Type"],
    hotels.map((hotel) => {
      const rooms = (hotel.rooms || []).filter((room) => available(room.type));
      return `<tr>${cell(hotel.city)}
      <td class="hotel-name"><strong>${escape(hotel.name)}</strong>
        ${hotel.confirmation ? `<small>Confirmation ${escape(hotel.confirmation)}</small>` : ""}</td>
      ${cell(hotel.checkIn, "date")}${cell(hotel.checkOut, "date")}${cell(hotel.nights, "number")}
      <td>${rooms.length ? rooms.map((room) => `<div>${escape(room.type)}
        ${room.rooms && !/sharing/i.test(room.type) ? ` <span class="quantity">× ${escape(room.rooms)}</span>` : ""}</div>`).join("")
        : '<span class="empty-value" aria-label="Room type unavailable">—</span>'}</td></tr>`;
    }));
}

function transportTable(transport) {
  if (!transport.length) return "";
  const remarks = transport.some((row) => available(row.remarks));
  const sectorLabel = (value) => String(value || "")
    .replace(/^(Jeddah|Madinah) Airport → \1 Hotel$/i, "$1 · Arrival transfer")
    .replace(/^(Jeddah|Madinah) Hotel → \1 Airport$/i, "$1 · Departure transfer");
  return heading("03", "Transportation") + table("transport",
    ["Movement Date", "Sector", "Vehicle / Service", ...(remarks ? ["Remarks"] : [])],
    transport.map((row) => `<tr>${cell(formatBusinessDate(row.date), "date")}${cell(sectorLabel(row.sector))}${cell(row.vehicle)}
      ${remarks ? cell(row.remarks) : ""}</tr>`));
}

function renderVoucher(voucher, status, qr) {
  const { snapshot } = voucher;
  const { packages, pilgrims } = snapshot;
  const single = packages.length === 1;
  const primary = single ? packages[0] : {};
  const settings = primary.settings || {};
  const agencyLogo = logo(snapshot.agencyLogo, "Agency logo");
  const providerLogo = logo(settings.logo, "Service provider logo");
  const company = (entry) => entry.companyCode ? `<small class="company-code">Company Code<strong>${escape(entry.companyCode)}</strong></small>` : "";
  const midsection = packages.map((pkg, index) => `<section class="package">
    ${single ? "" : `<h3>${escape(packageLabel(pkg, index))}</h3>`}
    ${single ? "" : (pkg.settings?.logo || pkg.settings?.companyCode
      ? `<div class="package-provider">${logo(pkg.settings.logo, "Service provider logo")}${company(pkg.settings)}</div>` : "") +
      cards(card("Group Code", pkg.groupCode) + card("Group Leader", pkg.leader) +
        card("Service Provider / Shirka", pkg.settings?.providerName))}
    ${flightTables(pkg.flights)}${hotelTable(pkg.hotels)}${transportTable(pkg.transport)}
    </section>`).join("");
  const hasPassports = pilgrims.some((person) => available(person.passport));
  const qrImage = status === "Issued" ? logo(qr, "Voucher verification QR code") : "";
  const verification = qrImage ? `<div class="verify" data-optional-artwork>${qrImage}
    <div><strong>Verify this voucher</strong><small>Scan to check its current status.</small></div></div>` : "";
  const referenceCards = packages.map((pkg, index) => {
    const code = pkg.settings?.shirkaCode;
    if (!available(code)) return "";
    return `<div class="shirka"><small>Shirka Reference / Code</small><strong>${escape(code)}</strong>
      ${single ? "" : `<small>${escape(packageLabel(pkg, index))}</small>`}</div>`;
  }).join("");
  const notes = packages.map((pkg, index) => {
    const content = card("Instructions", pkg.settings?.instructions, "note") + card("Remarks", pkg.settings?.remarks, "note");
    return content ? `${single ? "" : `<h3>${escape(packageLabel(pkg, index))}</h3>`}${cards(content)}` : "";
  }).join("");
  const notice = status === "Issued" ? "" : status === "Preview"
    ? "PREVIEW ONLY · NOT AN ISSUED VOUCHER" : `${status.toUpperCase()} · NOT VALID FOR TRAVEL`;
  const passengerTable = pilgrims.length ? table("pilgrims", ["Name as in Passport", ...(hasPassports ? ["Passport Number"] : [])],
    pilgrims.map((person) => `<tr>${cell(person.name)}${hasPassports
      ? available(person.passport) ? cell(person.passport) : '<td class="empty-value" aria-label="Passport number unavailable">—</td>'
      : ""}</tr>`)) : "";
  const aside = referenceCards || verification ? `<aside class="verification">${referenceCards}${verification}</aside>` : "";
  const split = passengerTable && aside && pilgrims.length <= 8;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
  <title>Umrah Travel Voucher ${escape(voucher.number)}</title>
  <style>
  @page{size:A4 portrait;margin:10mm}
  :root{--navy:#10304c;--deep:#0b253b;--gold:#c6a05b;--gold-light:#ecd6a8;--teal:#078592;
    --green:#18765d;--bronze:#927034;--transport:#087c83;--purple:#67518f;
    --ink:#172b3d;--muted:#526579;--line:#d8e2e8;--surface:#f4f7fa;--white:#fff}
  *{box-sizing:border-box;print-color-adjust:exact;-webkit-print-color-adjust:exact}
  body{margin:0 auto;max-width:190mm;background:var(--white);color:var(--ink);font:9.4pt/1.25 "Segoe UI",Arial,sans-serif}
  header{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,4.4fr) minmax(0,1fr);align-items:center;
    gap:8pt;padding:10pt 11pt 9pt;background:var(--deep);color:var(--white);border-top:3pt solid var(--gold);
    border-bottom:1pt solid var(--gold);border-radius:5pt 5pt 0 0;text-align:center;break-inside:avoid}
  header .agency{grid-column:2;min-width:0;overflow-wrap:anywhere}
  header.without-artwork .agency{grid-column:1/-1}
  header .left{grid-column:1;grid-row:1}header .right{grid-column:3;grid-row:1}
  header img,.package-provider img{display:block;max-width:100%;width:auto;height:auto;max-height:45pt;margin:auto;
    padding:3pt;background:var(--white);border-radius:3pt;object-fit:contain}
  .agency-name{display:block;font-size:20pt;line-height:1.13;font-weight:750}
  h1{margin:0;font-size:17pt;line-height:1.15;letter-spacing:.095em}
  .agency-name+h1{font-size:15pt;margin-top:5pt}
  .subtitle{margin-top:5pt;color:var(--gold-light);font-size:8pt;font-weight:650;letter-spacing:.15em}
  .company-code{display:block;font-size:7.7pt;overflow-wrap:anywhere}
  .company-code strong{display:block;font-size:9.2pt}
  header .company-code{color:var(--gold-light)}header img+.company-code{margin-top:4pt}
  h2,h3,h4,p,dl,dd,ul{margin:0}
  h2{padding:4pt 8pt;margin:7pt 0 4pt;background:var(--navy);color:var(--white);
    border-radius:3pt;text-align:center;text-transform:uppercase;letter-spacing:.11em;font-size:10pt;
    line-height:1.2;font-weight:750;break-after:avoid}
  h2 span,h2 b{color:var(--gold-light)}h2 b{padding:0 5pt}
  h3{font-size:10pt;margin:7pt 0 3pt;overflow-wrap:anywhere;break-after:avoid}
  .notice{padding:5pt;margin:5pt 0;background:#fdf6e7;color:#754b17;border:1px solid var(--gold);
    text-align:center;font-weight:700;break-inside:avoid}
  .cards{display:flex;flex-wrap:wrap;gap:4pt;margin:6pt 0}
  .card{--accent:var(--teal);flex:1 1 29%;min-width:0;padding:5pt 8pt 6pt;border:1px solid var(--line);
    border-top:2pt solid var(--accent);border-radius:4pt;background:var(--white);
    break-inside:avoid;overflow-wrap:anywhere}
  .card dt,.shirka small{font-size:8pt;font-weight:650;color:var(--muted)}
  .card dd{margin-top:2pt;font-size:11pt;font-weight:700;white-space:pre-wrap}
  .card.reference{--accent:var(--gold)}.reference dd{font-size:10.2pt;font-variant-numeric:tabular-nums}
  .cards:has(> .card:nth-child(4):last-child)>.card{flex-basis:45%}
  .card.group{--accent:var(--purple)}.card.provider{--accent:var(--bronze)}
  .card.count{--accent:var(--green)}.card.date-issued{--accent:var(--gold)}.card.note{flex-basis:45%}.note dd{font-size:9.4pt;font-weight:400}
  .package+.package{margin-top:8pt;border-top:1px solid var(--gold)}
  .package-provider{display:flex;align-items:center;gap:6pt}.package-provider img{margin:0;max-width:65pt}
  table{width:100%;border-collapse:separate;border-spacing:0;border-inline:1px solid var(--line)}
  thead{display:table-header-group}
  th,td{padding:2.6pt 5.5pt;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle;overflow-wrap:anywhere}
  thead th{background:var(--table-accent,var(--navy));color:var(--white);font-size:8.5pt;font-weight:700}
  tbody tr:nth-child(even){background:var(--surface)}tr{break-inside:avoid}
  .flight-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:stretch;gap:5pt;break-inside:avoid}
  .flight{--table-accent:var(--teal)}.flight.departure{--table-accent:var(--green)}
  .flight:only-child{grid-column:1/-1}
  .flight thead th{text-align:center;text-transform:uppercase;letter-spacing:.075em}
  .flight tbody th{width:43%;font-size:8.5pt;color:var(--muted);font-weight:600}
  .flight td{font-weight:650}
  .hotels{--table-accent:var(--bronze)}.hotels th:nth-child(2){width:34%}.hotels th:nth-child(6){width:19%}
  .hotel-name strong{font-weight:700}.hotel-name small,.quantity,.empty-value{color:var(--muted)}
  .transport{--table-accent:var(--transport)}.transport th:first-child{width:23%}
  .date,.number,.hotels th:nth-child(n+3):nth-child(-n+5),.transport th:first-child{text-align:center;font-variant-numeric:tabular-nums}
  .date,.quantity{white-space:nowrap}
  small{font-size:8pt;display:block}
  .pilgrims{--table-accent:var(--purple)}.pilgrims th:nth-child(2){width:38%}
  .pilgrim-layout.split{display:grid;grid-template-columns:minmax(0,2.35fr) minmax(0,1fr);align-items:start;gap:6pt;break-inside:avoid}
  .verification{display:flex;flex-wrap:wrap;gap:5pt;margin-top:4pt}
  .split .verification{display:grid;margin-top:0}
  .shirka,.verify{min-width:0;padding:5pt 7pt;border:1px solid var(--line);border-radius:4pt;break-inside:avoid}
  .shirka{background:#faf7ef;border-left:2pt solid var(--gold);overflow-wrap:anywhere}
  .shirka strong{display:block;margin-top:2pt;font-size:11pt;letter-spacing:.055em}
  .verify{display:flex;align-items:center;gap:6pt;color:var(--muted);background:var(--surface)}
  .verify img{display:block;width:20mm;height:20mm;padding:2mm;flex-shrink:0;object-fit:contain;background:var(--white)}
  .support-group{padding:7pt 10pt;margin-top:6pt;color:var(--white);background:var(--deep);
    border-top:2pt solid var(--gold);border-radius:0 0 4pt 4pt;break-inside:avoid}
  .teams{display:flex}.team{flex:1 1 0;min-width:0;overflow-wrap:anywhere}
  .team+.team{border-left:1px solid #587081;margin-left:9pt;padding-left:9pt}
  footer h4{font-size:8pt;letter-spacing:.095em;text-transform:uppercase;color:var(--gold-light);margin-bottom:2pt}
  footer h3{margin:0 0 4pt;color:var(--gold-light)}
  footer ul{list-style:none;padding:0;display:flex;flex-wrap:wrap;column-gap:8pt;font-size:13pt;font-weight:700;font-variant-numeric:tabular-nums}
  footer p{margin-top:2pt;font-size:8.5pt;color:#d8e2e8}
  @media screen{body{padding:8pt}}
  @media screen and (max-width:530px){
    header{padding-inline:6pt;gap:4pt}.agency-name{font-size:15pt}.agency-name+h1,h1{font-size:11pt}
    .card{flex-basis:44%}.flight-pair,.pilgrim-layout.split{grid-template-columns:1fr}
    .date{white-space:normal}
  }
  </style></head><body>
  <header${agencyLogo || providerLogo || settings.companyCode ? "" : ' class="without-artwork"'}>
    ${agencyLogo ? `<div class="left" data-optional-artwork>${agencyLogo}</div>` : ""}
    <div class="agency">${snapshot.agencyName ? `<strong class="agency-name">${escape(snapshot.agencyName)}</strong>` : ""}
      <h1>UMRAH TRAVEL VOUCHER</h1><div class="subtitle">FLIGHTS • ACCOMMODATION • TRANSPORT</div></div>
    ${providerLogo || settings.companyCode ? `<div class="right"${settings.companyCode ? "" : " data-optional-artwork"}>${providerLogo}${company(settings)}</div>` : ""}
  </header>
  ${notice ? `<p class="notice">${escape(notice)}</p>` : ""}
  ${cards(card("Voucher Number", voucher.number, "reference") + card("Group Code", primary.groupCode, "group") +
    card("Group Leader", primary.leader) + card("Service Provider / Shirka", settings.providerName, "provider") +
    card("Total Pilgrims", pilgrims.length, "count") + card("Issue Date", formatBusinessDate(voucher.issuedAt), "date-issued"))}
  ${midsection}
  ${passengerTable || aside || notes ? heading("04", "Pilgrims & Verification") : ""}
  ${passengerTable || aside ? `<div class="pilgrim-layout${split ? " split" : ""}">${passengerTable}${aside}</div>` : ""}
  ${notes}${supportFooter(packages)}
  </body></html>`;
}

module.exports = { renderVoucher, escape };
