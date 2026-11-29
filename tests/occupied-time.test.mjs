import {test} from 'node:test';
import assert from 'node:assert/strict';
import {occupiedTimeLayout} from '../src/occupied-time.js';
import {normalizeEvents,validateConfig} from '../src/calendar-model.js';
const zone='Europe/Madrid',source={entity:'calendar.example',color:'#edbd61'};
const events=raw=>normalizeEvents(raw,source,zone);
const event=(start,end)=>({summary:'Event',start,end});
test('empty hours before, between and after events disappear; duration is retained',()=>{
  const layout=occupiedTimeLayout(events([event('2026-10-06T08:30:00+02:00','2026-10-06T09:30:00+02:00'),event('2026-10-06T18:00:00+02:00','2026-10-06T19:00:00+02:00')]),['2026-10-06'],zone,7,23);
  assert.deepEqual(layout.rows.map(row=>row.label),['08:00','09:00','18:00']);
  assert.equal(layout.columns[0].boxes[0].top,.5);assert.equal(layout.columns[0].boxes[0].height,1);
  assert.equal(layout.columns[0].boxes[1].top,2);assert.equal(layout.columns[0].boxes[1].height,1);
});
test('exclusive end does not occupy the next hour; filtering to empty is neutral',()=>{
  const layout=occupiedTimeLayout(events([event('2026-10-06T08:00:00+02:00','2026-10-06T09:00:00+02:00')]),['2026-10-06'],zone,7,23);
  assert.deepEqual(layout.rows.map(row=>row.label),['08:00']);
  assert.deepEqual(occupiedTimeLayout([],['2026-10-06'],zone,7,23).rows,[]);
});
test('week shares occupied hours across dates; all-day events do not fill timed rows',()=>{
  const layout=occupiedTimeLayout(events([event('2026-10-06T08:00:00+02:00','2026-10-06T09:00:00+02:00'),event('2026-10-07T18:00:00+02:00','2026-10-07T19:00:00+02:00'),event('2026-10-06','2026-10-07')]),['2026-10-06','2026-10-07'],zone,7,23);
  assert.deepEqual(layout.rows.map(row=>row.label),['08:00','18:00']);
  assert.equal(layout.columns[0].allDay.length,1);assert.equal(layout.columns[1].allDay.length,0);
  assert.equal(layout.columns[1].boxes[0].top,1);
});
test('overlap lanes and adjacent events retain independent clickable geometry',()=>{
  const layout=occupiedTimeLayout(events([event('2026-10-06T08:30:00+02:00','2026-10-06T09:30:00+02:00'),event('2026-10-06T09:00:00+02:00','2026-10-06T09:15:00+02:00'),event('2026-10-06T09:30:00+02:00','2026-10-06T10:30:00+02:00')]),['2026-10-06'],zone,7,23);
  const boxes=layout.columns[0].boxes;
  assert.equal(boxes[0].lanes,2);assert.equal(boxes[1].lane,1);assert.equal(boxes[1].height,.25);assert.equal(boxes[2].lanes,1);
});
test('overnight clips at each day; DST repeat retains actual elapsed duration',()=>{
  const night=events([event('2026-10-06T23:30:00+02:00','2026-10-07T01:00:00+02:00')]);
  assert.equal(occupiedTimeLayout(night,['2026-10-06'],zone,0,24).columns[0].boxes[0].height,.5);
  assert.equal(occupiedTimeLayout(night,['2026-10-07'],zone,0,24).columns[0].boxes[0].height,1);
  const dst=occupiedTimeLayout(events([event('2026-10-25T02:00:00+02:00','2026-10-25T03:00:00+01:00')]),['2026-10-25'],zone,0,24);
  assert.deepEqual(dst.rows.map(row=>row.label),['02:00','02:00']);assert.equal(dst.columns[0].boxes[0].height,2);
});
test('occupied-hours option remains opt-in and rejects ambiguous values',()=>{
  assert.equal(validateConfig({entities:['calendar.a']}).hide_empty_hours,false);
  assert.equal(validateConfig({entities:['calendar.a'],hide_empty_hours:true}).hide_empty_hours,true);
  assert.throws(()=>validateConfig({entities:['calendar.a'],hide_empty_hours:'yes'}));
});
test('quarter-hour rows remove partial-hour gaps and project short events exactly',()=>{
  const layout=occupiedTimeLayout(events([event('2026-10-06T08:30:00+02:00','2026-10-06T09:30:00+02:00'),event('2026-10-06T10:45:00+02:00','2026-10-06T11:00:00+02:00')]),['2026-10-06'],zone,7,23,15);
  assert.deepEqual(layout.rows.map(row=>row.label),['08:30','08:45','09:00','09:15','10:45']);
  assert.equal(layout.columns[0].boxes[0].height,4);assert.equal(layout.columns[0].boxes[1].height,1);assert.equal(layout.columns[0].boxes[1].top,4);
});
