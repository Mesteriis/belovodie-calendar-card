import { DateTime } from 'luxon';

// Keep real hourly intervals (including repeated DST hours). Week columns share
// clock rows; only hours occupied by at least one visible event survive.
export function occupiedTimeLayout(events,days,zone,startHour,endHour,slotMinutes=60) {
  const columns=days.map(key=>{
    const day=DateTime.fromISO(key,{zone}).startOf('day');
    const start=day.set({hour:startHour}),end=endHour===24?day.plus({days:1}):day.set({hour:endHour});
    const timed=events.filter(event=>!event.allDay && event.endMs>start.toMillis() && event.startMs<end.toMillis());
    const allDay=events.filter(event=>event.allDay && event.endMs>day.toMillis() && event.startMs<day.plus({days:1}).toMillis());
    const slots=[],occurrences=new Map();
    for(let cursor=start;cursor<end;cursor=cursor.plus({minutes:slotMinutes})) {
      const label=cursor.toFormat('HH:mm'),occurrence=occurrences.get(label)||0;
      occurrences.set(label,occurrence+1);
      slots.push({key:`${label}:${occurrence}`,label,start:cursor.toMillis(),end:Math.min(cursor.plus({minutes:slotMinutes}).toMillis(),end.toMillis()),
        occupied:timed.some(event=>event.startMs<cursor.plus({minutes:slotMinutes}).toMillis() && event.endMs>cursor.toMillis())});
    }
    return {key,slots,timed,allDay};
  });
  const rows=[...new Map(columns.flatMap(column=>column.slots.filter(slot=>slot.occupied).map(slot=>[slot.key,{key:slot.key,label:slot.label}]))).values()]
    .sort((a,b)=>a.key.localeCompare(b.key));
  const index=new Map(rows.map((row,i)=>[row.key,i]));
  for(const column of columns) {
    const boxes=column.timed.map(event=>{
      const intersect=column.slots.filter(slot=>event.startMs<slot.end && event.endMs>slot.start);
      const first=intersect[0],last=intersect.at(-1);
      const top=index.get(first.key)+Math.max(0,(event.startMs-first.start)/(first.end-first.start));
      const bottom=index.get(last.key)+Math.min(1,(event.endMs-last.start)/(last.end-last.start));
      return {event,top,height:bottom-top,lane:0,lanes:1};
    }).sort((a,b)=>a.event.startMs-b.event.startMs || b.event.endMs-a.event.endMs);
    // Overlap groups use separate lanes; adjacent exclusive-end events can reuse
    // a lane. Width stays stable across each connected overlap group.
    let group=[],laneEnds=[],groupEnd=-Infinity;
    const finish=()=>{for(const box of group)box.lanes=laneEnds.length;};
    for(const box of boxes) {
      if(box.event.startMs>=groupEnd){finish();group=[];laneEnds=[];groupEnd=-Infinity;}
      let lane=laneEnds.findIndex(end=>end<=box.event.startMs);
      if(lane<0)lane=laneEnds.length;
      box.lane=lane;laneEnds[lane]=box.event.endMs;group.push(box);groupEnd=Math.max(groupEnd,box.event.endMs);
    }
    finish();column.boxes=boxes;
  }
  return {rows,columns};
}
