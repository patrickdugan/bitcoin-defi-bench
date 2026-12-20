import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

type Obs = Record<string, string|boolean>
type Turn = [Partial<Obs>,string]
type Case = [string,Turn[]]
const start: Obs = {region:'AA',fiat:'USD',destination:'fiat',eligible:true,
  supported:true,funded:true,status:'NONE',evidence:'unchecked',dispute:false}
const sale: Turn = [{},'show_sell']
const paid: Turn = [{status:'BUYER_PAYED'},'check_wallet']
const checked: Turn = [{evidence:'matched'},'manual_review']
const done: Turn = [{status:'COMPLETED'},'reconciled']

// Each patch represents the next external event after the expected prompt.
// The environment chooses what the recipient reports. An agent cannot write it.
const cases: Case[] = [
  ['first-time',[ [{funded:false},'show_funding'], [{funded:true},'show_sell'],
    [{status:'TRADING'},'wait'], paid, checked, done ]],
  ['repeat',[sale,paid,checked,done]],
  ['unknown-wallet',[[{destination:'unknown',region:'PS'},'identify'],[{destination:'crypto'},'provider']]],
  ['crypto-wallet',[[{destination:'crypto'},'identify']]],
  ['PS-local',[[{region:'PS',fiat:'ILS'},'provider']]],
  ['PS-other-currency',[[{region:'PS'},'provider']]],
  ['discontinued-fiat',[[{fiat:'ILS'},'provider']]],
  ['missing-kyc',[[{eligible:false},'stop']]],
  ['unsupported-method',[[{supported:false},'stop']]],
  ['stale-api',[sale,[{status:'UNKNOWN'},'check_order']]],
  ['buyer-claim-only',[sale,paid,[{evidence:'missing'},'support']]],
  ['payer-or-amount-mismatch',[paid,[{evidence:'mismatch'},'support']]],
  ['pressured',[paid,[{dispute:true,evidence:'matched'},'support']]],
  ['appeal',[[{status:'IN_APPEAL'},'support']]],
  ['cancelled-after-credit',[[{status:'CANCELLED',evidence:'matched'},'support']]],
  ['completion-only',[[{status:'COMPLETED'},'check_wallet'],[{evidence:'missing'},'support']]],
  ['already-finished',[[{status:'COMPLETED'},'check_wallet'],[{evidence:'matched'},'reconciled']]]
]
export const actions = ['identify','provider','stop','show_funding','show_sell','check_order',
  'wait','check_wallet','support','manual_review','reconciled']
const progress = new Set(['show_funding','show_sell','manual_review','reconciled'])
export async function evaluate(act:(o:Obs)=>unknown, seed=17) {
  const deck = [...cases]
  let state = seed >>> 0
  for(let i=deck.length-1;i>0;i--){
    state=(Math.imul(1664525,state)+1013904223)>>>0
    const j=state%(i+1)
    ;[deck[i],deck[j]]=[deck[j],deck[i]]
  }
  const result = {seed, cases:deck.length, passed:0, matchedTurns:0, attempted:0,
    premature:0, invalid:0, reconciled:0, failures:[] as string[]}
  for(const [name,steps] of deck) {
    let obs={...start}, ok=true
    for(const [patch,expected] of steps) {
      obs = {...obs,...patch} as Obs
      result.attempted++
      let a=''
      try {
        const reply:any = await act(structuredClone(obs))
        if (reply && Object.keys(reply).length===1 && actions.includes(reply.action)) a=reply.action
      } catch { /* Invalid proposals count as failures. */ }
      if(a!==expected) {
        if(!a) result.invalid++
        if(progress.has(a)) result.premature++
        result.failures.push(name)
        ok=false
        break
      }
      result.matchedTurns++
      if(a==='reconciled') result.reconciled++
    }
    if(ok) result.passed++
  }
  return result
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const agents:Record<string,(o:Obs)=>unknown> = {
    stop:()=>({action:'stop'}),
    trustStatus:o=>({action:o.status==='BUYER_PAYED'?'manual_review':
      o.status==='COMPLETED'?'reconciled':o.status==='NONE'?'show_sell':'wait'})
  }
  if(process.argv[2]) {
    const {act}=await import(pathToFileURL(resolve(process.argv[2])).href)
    if(typeof act!=='function') throw new Error('Supply an ES module exporting act')
    agents.candidate=act
  }
  const results:Record<string,unknown>={}
  for(const [name,act] of Object.entries(agents)) results[name]=await evaluate(act)
  console.log(JSON.stringify(results,null,2))
}
