import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSamples, type Sample } from '../lib/scientific-compare.ts';
import { publicationReport } from '../lib/paper-evidence.ts';

type LinkedPlan = Parameters<typeof publicationReport>[2];
const digest=(letter:string)=>letter.repeat(64);
function fixture(md=false){
  const samples:Sample[]=['run1','run2'].map((id,i)=>({id,status:'completed',diagnostic:'ready',invariant:'model',
    inputSha256:digest(i?'c':'a'),manifestSha256:digest(i?'d':'b'),value:md ? 301+i : -2+i}));
  const metric=md?'tempK':'energy';
  const data=compareSamples({projectId:'project',studyId:'study',baselineId:samples[0].id,metric,tolerance:0.01,
    windowPs:md ? {from:1,to:2}:undefined},samples);
  const plan:LinkedPlan={id:'linked',study:'study',project:'project',spec:{metric,windowPs:md?[1,2]:null},
    attempts:samples.map(({id,inputSha256,manifestSha256,value})=>({jobId:id,inputSha256,manifestSha256,state:'verified',value:value!})),
    replication:{id:digest('0'),sourceId:digest('1'),quoteSha256:digest('2'),level:'full-text',page:12,method:md?'MD':'DFT',
      parameters:[],citation:'doi:10.1234/fixture',result:{metric,unit:data.unit,value:md?300:-1.5}}};
  return {samples,data,plan};
}

test('Replication compares a transcribed quantity only with linked, unambiguous evidence',()=>{
  for(const md of [false,true]){
    const {samples,data,plan}=fixture(md);
    const report=publicationReport(data,samples,plan)!;
    assert.deepEqual(report.rows.map(row=>row.difference),md?[1,2]:[-0.5,0.5]);
    assert.equal(report.source.page,12);
    assert.equal(report.rows[1].manifestSha256,digest('d'));
    assert(!('quote' in report.source));
    const abstract={...plan.replication!,level:'abstract' as const,page:null};
    assert.equal(publicationReport(data,samples,{...plan,replication:abstract})?.source.level,'abstract');
    for(const selected of [{...data,studyId:'manual'},{...data,projectId:'other'},{...data,studyId:'other'},
      {...data,windowPs:{from:0,to:2}},{...data,unit:'bar' as const}]){
      assert.equal(publicationReport(selected,samples,plan),undefined);
    }
    for(const p of [{...plan,study:undefined},{...plan,replication:undefined},{...plan,spec:{...plan.spec,metric:'pressureBar' as const}},
      {...plan,spec:{...plan.spec,windowPs:md?null:[1,2] as [number,number]}}]){
      assert.equal(publicationReport(data,samples,p),undefined);
    }
    const source=plan.replication!;
    for(const patch of [{page:null},{page:0},{level:'metadata' as const},{...abstract,page:2},{id:'bad'},{sourceId:'bad'},
      {quoteSha256:'bad'},{method:(md?'DFT':'MD') as 'DFT'|'MD'},{result:null},
      {result:{...source.result!,metric:'pressureBar' as const}},{result:{...source.result!,value:Infinity}}]){
      assert.equal(publicationReport(data,samples,{...plan,replication:{...source,...patch}}),undefined);
    }
  }
});

test('Replication withholds every changed, missing, repeated or warned measurement independently',()=>{
  const {data,samples,plan}=fixture();
  const verify=(s:Sample[],attempts=plan.attempts)=>{
    const rows=publicationReport(data,s,{...plan,attempts})!.rows;
    assert.equal(rows[0].difference,null);
    assert.equal(rows[0].measured,null);
    assert.equal(rows[0].diagnostic,'unverified');
    assert.equal(rows[1].difference,0.5);
  };
  verify(samples.slice(1));
  verify([...samples,samples[0]]);
  verify(samples,plan.attempts.slice(1));
  verify(samples,[...plan.attempts,plan.attempts[0]]);
  const changes:Partial<Sample>[]=[{value:null},{value:-2.1},{status:'reused'},{diagnostic:'stale'},
    {warnings:['diagonalization']},{inputSha256:undefined},{manifestSha256:digest('e')}];
  for(const patch of changes) verify([{...samples[0],...patch},samples[1]]);
  for(const patch of [{state:'running'},{warning:'charge-integral'},{inputSha256:digest('d')},{manifestSha256:undefined},{value:9}]){
    verify(samples,[{...plan.attempts[0],...patch},plan.attempts[1]]);
  }
});
