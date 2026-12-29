const WeavingFoldingEntry = require("../models/WeavingFoldingEntry");
const { logActivity } = require("../utils/activityLogger");
const { generatePdfFromHtml } = require("../services/pdfService");
const service = require("../services/weaving/weavingFoldingService");
const aggregateService = require("../services/weaving/weavingProductionEntryService");
const uid = (req) => req.user?.id || req.userId;
const fail = (res, error, message) => res.status(error.statusCode || 500).json({ message: error.message || message });
exports.meta = async (req,res) => { try { return res.json({ data: await service.meta(uid(req)) }); } catch(error) { return fail(res,error,"Failed to load Folding setup"); } };
exports.resolveLoom = async (req,res) => { try { return res.json({ data: await service.resolveLoom(uid(req),req.params.loomId) }); } catch(error) { return fail(res,error,"Failed to resolve Loom"); } };
exports.list = async (req,res) => { try { return res.json({ data: await service.list(uid(req),req.query) }); } catch(error) { return fail(res,error,"Failed to load Folding entries"); } };
exports.create = async (req,res) => { try { const row=await service.create(uid(req),req.body); await logActivity({req,action:"create",module:"weaving.folding",moduleScope:"weaving",entityType:"WeavingFoldingEntry",entityId:row._id,title:row.thanNo}); return res.status(201).json({data:row}); } catch(error) { return fail(res,error,"Failed to save Folding entry"); } };
exports.update = async (req,res) => { try { return res.json({data:await service.update(uid(req),req.params.id,req.body)}); } catch(error) { return fail(res,error,"Failed to update Folding entry"); } };
exports.voidEntry = async (req,res) => { try { return res.json({data:await service.voidEntry(uid(req),req.actorId||uid(req),req.params.id,req.body.reason)}); } catch(error) { return fail(res,error,"Failed to void Folding entry"); } };
exports.stock = async (req,res) => { try { return res.json({data:await service.stockSummary(uid(req),req.query)}); } catch(error) { return fail(res,error,"Failed to load Fabric Stock"); } };
exports.stockHistory = async (req, res) => {
  try {
    return res.json({ data: await service.stockHistory(uid(req), req.query) });
  } catch (error) {
    if (!error.statusCode) console.error("Failed to load fabric movements", error);
    return res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : "Failed to load fabric movements" });
  }
};
exports.production = exports.stock;
exports.aggregateMeta = async (req,res) => { try { return res.json({data:await aggregateService.meta(uid(req))}); } catch(error) { return fail(res,error,"Failed to load production setup"); } };
exports.listAggregate = async (req,res) => { try { return res.json({data:await aggregateService.list(uid(req),req.query)}); } catch(error) { return fail(res,error,"Failed to load production entries"); } };
exports.createAggregate = async (req,res) => { try { const row=await aggregateService.create(uid(req),req.actorId||uid(req),req.body); await logActivity({req,action:"create",module:"weaving.folding",moduleScope:"weaving",entityType:"WeavingProductionEntry",entityId:row._id,title:"Aggregate production created"}); return res.status(201).json({data:row}); } catch(error) { return fail(res,error,"Failed to save production"); } };
exports.updateAggregate = async (req,res) => { try { const row=await aggregateService.update(uid(req),req.actorId||uid(req),req.params.id,req.body); await logActivity({req,action:"update",module:"weaving.folding",moduleScope:"weaving",entityType:"WeavingProductionEntry",entityId:row._id,title:"Aggregate production edited"}); return res.json({data:row}); } catch(error) { return fail(res,error,"Failed to update production"); } };
exports.voidAggregate = async (req,res) => { try { const row=await aggregateService.voidEntry(uid(req),req.actorId||uid(req),req.params.id,req.body.reason); await logActivity({req,action:"void",module:"weaving.folding",moduleScope:"weaving",entityType:"WeavingProductionEntry",entityId:row._id,title:"Aggregate production voided"}); return res.json({data:row}); } catch(error) { return fail(res,error,"Failed to void production"); } };
exports.parchi = async (req,res) => { try { const ids=String(req.query.ids||"").split(",").filter(Boolean); const rows=await WeavingFoldingEntry.find({userId:uid(req),status:"posted",...(ids.length?{_id:{$in:ids}}:{date:req.query.date})}).populate("loomId","loomNumber").populate("checkedByEmployeeId","name").sort({date:1,createdAt:1}).lean(); const totals=rows.reduce((s,r)=>({than:s.than+1,meter:s.meter+r.meter,kg:s.kg+r.weightKg,lbs:s.lbs+r.weightLbs,good:s.good+r.goodMeter,b:s.b+r.bGradeMeter,rejected:s.rejected+r.rejectedMeter}),{than:0,meter:0,kg:0,lbs:0,good:0,b:0,rejected:0}); const cells=rows.map(r=>`<tr><td>${r.date}</td><td>${r.loomId?.loomNumber||r.loomNumberSnapshot}</td><td>${r.thanNo}</td><td>${r.qualitySnapshot?.name||""}</td><td>${[r.qualitySnapshot?.warpCount,r.qualitySnapshot?.weftCount].filter(Boolean).join(" / ")}</td><td>${r.qualitySnapshot?.width||""}</td><td>${r.meter}</td><td>${r.weightKg}</td><td>${r.grade}</td><td>${r.checkedByEmployeeId?.name||""}</td></tr>`).join(""); const html=`<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Arial;margin:24px;color:#111827}h1{margin:0}p{color:#64748b}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{border:1px solid #cbd5e1;padding:7px;font-size:11px}th{background:#e2e8f0}.totals{margin-top:16px;font-weight:bold;display:flex;gap:18px;flex-wrap:wrap}@media print{button{display:none}}</style></head><body><h1>Folding Production Sheet</h1><p>Internal operational production record</p><table><thead><tr><th>Date</th><th>Loom</th><th>Than</th><th>Quality</th><th>Count</th><th>Width</th><th>Meter</th><th>KG</th><th>Grade</th><th>Checker</th></tr></thead><tbody>${cells}</tbody></table><div class="totals"><span>Than: ${totals.than}</span><span>Meter: ${totals.meter}</span><span>KG: ${totals.kg}</span><span>LBS: ${totals.lbs}</span><span>Good: ${totals.good} M</span><span>B Grade: ${totals.b} M</span><span>Rejected: ${totals.rejected} M</span></div></body></html>`; if(req.query.format==="pdf"){const pdf=await generatePdfFromHtml(html);res.set({"Content-Type":"application/pdf","Content-Disposition":"attachment; filename=Folding-Production-Sheet.pdf"});return res.send(pdf);} return res.send(html); } catch(error){return fail(res,error,"Failed to print Folding Production Sheet");} };

const { withLegacyFinancialFence } = require("../services/financialFence");
for (const operation of ["create", "update", "voidEntry", "createAggregate", "updateAggregate", "voidAggregate"]) {
  exports[operation] = withLegacyFinancialFence(exports[operation]);
}
