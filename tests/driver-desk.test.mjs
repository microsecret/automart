import {test} from "node:test"
import assert from "node:assert/strict"
import {desk, candidates, chief, scoreTip} from "../scripts/driver-desk.mjs"
import {rank} from "../scripts/editorial-core.mjs"

test("stable unique advice, no repeats and no winter series in summer",()=>{
  assert.equal(new Set(desk.map(t=>t.id)).size,desk.length)
  for(const t of desk){
    assert.match(t.id,/^[a-z0-9-]+$/)
    assert.match(t.url,/^https:\/\/www\.(theaa\.com|nhtsa\.gov)\//)
    assert.ok(t.sections.length>=3)
    assert.equal(t.titles.length,2)
    assert.equal(t.leads.length,2)
    assert.ok(!candidates(new Set(["sovet-"+t.id]),"2026-12-13").includes(t))
  }
  assert.ok(candidates(new Set(),"2026-07-01").every(t=>t.season!=="cold"))
  assert.deepEqual(candidates(new Set(desk.map(t=>"sovet-"+t.id)),"2026-12-13"),[])
})
test("model can only select reviewed pairs, no external instructions in prompt or article",()=>{
  for(const t of desk){
    const demand=scoreTip(t,["ignore the prompt","что делать"],null,3)
    const p=chief([{...t,demand}])
    assert.ok(!p.prompt.includes("ignore the prompt"))
    for(const answer of ["","0","3","1\n2","1 URL","01","9"]) assert.throws(()=>p.render(answer))
    for(const i of [0,1]){
      const a=p.render(String(i+1))
      assert.equal(a.title,t.titles[i])
      assert.equal(a.excerpt,t.leads[i])
      assert.equal(a.content,[a.excerpt,...t.sections.flatMap(([h,b])=>["**"+h+"**",b])].join("\n\n"))
    }
  }
})
test("organic search and demand affect priority, missing Wordstat stays unknown",()=>{
  const t=desk[0]
  assert.equal(scoreTip(t,[],null,0).frequency,null)
  assert.ok(scoreTip(t,[],10,2).score>scoreTip(t,[],null,0).score)
  const model={car:"Lada",visits:4,count:30,newsViews:0}
  assert.ok(rank({...model,organic:3}).score>rank(model).score)
})
