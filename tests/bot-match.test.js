import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateBotMatch} from '../scripts/simulate-bot-match.mjs';

test('ordinary opening wallets fund real towns, trade and fighting on the match island', {timeout:180000}, async()=>{
  const result=await simulateBotMatch({seconds:300});
  assert.equal(result.builders.length,15);
  assert.ok(result.builders.every(bot=>bot.stats.houses>=5),'each physical founder reaches the six-house station milestone');
  assert.ok(result.builders.some(bot=>bot.stats.oreStrikes>0),'desert founders actually mine deposits');
  assert.ok(result.final.trains>=8,'multiple teams fund engines, rather than only decorative track');
  assert.ok(result.final.delivered.food>=12,'paid trains complete real food deliveries');
  assert.ok(result.final.delivered.resources>0,'allied resource trade also runs');
  assert.ok(Object.values(result.militaryPurchases).reduce((sum,n)=>sum+n,0)>=4,'trade funds recruitment');
  assert.ok(result.militaryBots.some(bot=>!bot.ownerId.startsWith('team-01-')&&bot.recruits>0),'enemy teams field troops');
  assert.ok(result.final.military.shots>0&&result.final.military.hits>0,'troops advance into actual combat');
});
