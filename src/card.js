import { LitElement,html,css,unsafeCSS,nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { agendaDelay,unfinishedEvents } from './agenda-motion.js';
import { occupiedTimeLayout } from './occupied-time.js';
import { Calendar } from '@fullcalendar/core';
import dayGrid from '@fullcalendar/daygrid';
import timeGrid from '@fullcalendar/timegrid';
import interaction from '@fullcalendar/interaction';
import luxonPlugin from '@fullcalendar/luxon3';
import ru from '@fullcalendar/core/locales/ru';
import es from '@fullcalendar/core/locales/es';
import { DateTime } from 'luxon';
import { VIEWS,validateConfig,dayKey,shiftDay,eventsOnDay,fetchCalendars,dayRange,calendarWarnings } from './calendar-model.js';
import styles from './card.css';
import vendorStyles from './vendor-calendar.css';

class BelovodieCalendarCard extends LitElement {
  static properties = { _config:{state:true},_view:{state:true},_selected:{state:true},_events:{state:true},_loading:{state:true},_failed:{state:true},_hidden:{state:true},_detail:{state:true},_revision:{state:true},_sources:{state:true},_inventoryFailed:{state:true},_statuses:{state:true} };
  static styles=[css`${unsafeCSS(vendorStyles)}`,css`${unsafeCSS(styles)}`];
  constructor() {
    super();this._agendaClock=Date.now();this._agendaMotions=new Map();this._statuses={};this._events=[];this._failed=[];this._hidden=new Set();this._loading=false;this._requestId=0;this._revision=0;
    this._onVisibility=()=>{this._resetAgendaMotion();if(document.visibilityState==='visible'){this.requestUpdate();this._load();}};
  }
  setConfig(config) {
    this._resetAgendaMotion();this._config=validateConfig(config);this._view=this._config.default_view;this._sources=this._config.entities;this._inventoryFailed=false;this._statuses={};
    this._resize?.disconnect();this._calendar?.destroy();this._calendar=null;this._range=null;this._requestId++;
    this._selected=dayKey(new Date(),this._zone());this._hidden=new Set();
    this.style.height=this._config.height;this.requestUpdate();
  }
  set hass(hass) {
    const previous=this._hass;this._hass=hass;
    if (!this._config) return;
    if (this._calendar && this._calendar.getOption('timeZone')!==this._zone()) {
      this._calendar.setOption('timeZone',this._zone());this._selected=dayKey(this._calendar.getDate(),this._zone());
    }
    this._revision++;
    const changed=!previous || this._config.entities.some(s=>previous.states[s.entity]!==hass.states[s.entity]);
    if (changed && this._range) this._load();
  }
  _zone() { return this._config?.time_zone || this._hass?.config?.time_zone || Intl.DateTimeFormat().resolvedOptions().timeZone; }
  _locale() { return this._config?.language || this._hass?.locale?.language || 'ru'; }
  _name(entity) {return this._config.entities.find(s=>s.entity===entity)?.name || this._hass?.states[entity]?.attributes?.friendly_name || entity;}
  connectedCallback() {
    super.connectedCallback();this._agendaClock=Date.now();
    this._timer=setInterval(()=>{this._revision++;this._load();},300000);
    document.addEventListener('visibilitychange',this._onVisibility);
    this.updateComplete.then(()=>this._initialize());
  }
  disconnectedCallback() {
    this._resetAgendaMotion();super.disconnectedCallback();clearInterval(this._timer);document.removeEventListener('visibilitychange',this._onVisibility);
    this._resize?.disconnect();this._calendar?.destroy();this._calendar=null;this._requestId++;
  }
  updated() { this._initialize();this._scheduleAgendaMotion(); }
  _resetAgendaMotion() {
    clearTimeout(this._agendaTimer);
    for(const animations of this._agendaMotions.values())for(const animation of animations)animation.cancel();
    this._agendaMotions.clear();this._agendaClock=Date.now();
  }
  _scheduleAgendaMotion() {
    clearTimeout(this._agendaTimer);
    if(this._config?.agenda_animation!=='flight' || !this.isConnected || document.visibilityState!=='visible')return;
    const rows=[...this.renderRoot.querySelectorAll('.agenda-row')].filter(row=>!this._agendaMotions.has(row));
    const delay=agendaDelay(rows.map(row=>Number(row.dataset.end)),Date.now());
    if(delay!==null)this._agendaTimer=setTimeout(()=>this._finishAgendaEvents(),delay);
  }
  _finishAgendaEvents() {
    if(!this.isConnected || this._config?.agenda_animation!=='flight')return;
    const now=Date.now(),reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    for(const row of this.renderRoot.querySelectorAll('.agenda-row')) {
      if(Number(row.dataset.end)>now || this._agendaMotions.has(row))continue;
      const button=row.querySelector('button');
      if(reduced || !row.getClientRects().length || document.visibilityState!=='visible')continue;
      // layout height is in CSS pixels even when the dashboard uses CSS zoom.
      const height=row.offsetHeight,options={duration:500,easing:'cubic-bezier(.22,.61,.36,1)',fill:'forwards'};
      if(row.contains(this.renderRoot.activeElement)) {
        const buttons=[...this.renderRoot.querySelectorAll('.agenda-row button')];
        buttons.find(item=>Number(item.parentElement.dataset.end)>now)?.focus({preventScroll:true});
      }
      button.disabled=true;
      const flight=button.animate([{transform:'translateX(0)',opacity:1},{transform:'translateX(115%)',opacity:0}],options);
      const collapse=row.animate([{height:`${height}px`,offset:0},{height:`${height}px`,offset:.25},{height:'0px',offset:1}],options);
      this._agendaMotions.set(row,[flight,collapse]);
      Promise.all([flight.finished,collapse.finished]).then(()=>{
        this._agendaMotions.delete(row);
        if(!this.isConnected)return;
        this._agendaClock=Date.now();
        this.requestUpdate();
      }).catch(()=>{}); // cancellation is expected on disconnect/config/visibility changes
    }
    this._agendaClock=now;this.requestUpdate();
    this._scheduleAgendaMotion();
  }
  _initialize() {
    const container=this.renderRoot.querySelector('#calendar');
    if (!container || this._calendar || !this._config || !this.isConnected) return;
    this._calendar=new Calendar(container,{
      plugins:[dayGrid,timeGrid,interaction,luxonPlugin],locales:[ru,es],locale:this._locale(),timeZone:this._zone(),
      initialView:VIEWS[this._view],initialDate:this._selected,headerToolbar:false,firstDay:1,
      height:'100%',expandRows:true,nowIndicator:true,allDaySlot:true,allDayText:'Весь день',
      slotMinTime:`${String(this._config.start_hour).padStart(2,'0')}:00:00`,slotMaxTime:`${String(this._config.end_hour).padStart(2,'0')}:00:00`,
      slotDuration:'01:00:00',slotLabelInterval:'01:00:00',slotLabelFormat:{hour:'2-digit',minute:'2-digit',hour12:false},
      eventTimeFormat:{hour:'2-digit',minute:'2-digit',hour12:false},dayMaxEvents:true,fixedWeekCount:false,
      displayEventEnd:true,eventClick:arg=>{arg.jsEvent.preventDefault();this._openEvent(arg.event.id);},
      eventDidMount:arg=>{arg.el.tabIndex=0;arg.el.setAttribute('role','button');arg.el.setAttribute('aria-label',arg.event.title);arg.el.addEventListener('keydown',event=>{if(event.key==='Enter' || event.key===' '){event.preventDefault();this._openEvent(arg.event.id);}});},
      dateClick:arg=>{this._selected=dayKey(arg.date,this._zone());this._load();},
      datesSet:arg=>{this._range={start:arg.startStr,end:arg.endStr};this._load();}
    });
    this._calendar.render();
    this._resize=new ResizeObserver(()=>this._calendar?.updateSize());this._resize.observe(container);
  }
  async _load() {
    if (!this._hass || !this._range || !this.isConnected) return;
    const requestId=++this._requestId,zone=this._zone();
    const tomorrow=shiftDay(this._selected,2,zone);
    const end=DateTime.fromISO(this._range.end,{zone}).toMillis()>DateTime.fromISO(tomorrow,{zone}).toMillis()?this._range.end:DateTime.fromISO(tomorrow,{zone}).toISO();
    this._loading=true;
    const result=await fetchCalendars(this._hass,this._config.entities,{...this._range,end},zone);
    if (requestId!==this._requestId || !this.isConnected) return;
    if(this._config.agenda_animation==='flight'){this._finishAgendaEvents();this._agendaClock=Date.now();}
    this._statuses=result.statuses;this._events=result.events;this._failed=result.failed;this._sources=result.sources;this._inventoryFailed=result.inventoryFailed;this._loading=false;this._applyEvents();
  }
  _applyEvents() {
    if (!this._calendar) return;
    this._calendar.batchRendering(()=>{this._calendar.removeAllEvents();this._calendar.addEventSource(this._events.filter(event=>!this._hidden.has(event.extendedProps.source)));});
  }
  _setView(view) {
    // Explicitly anchor each view to the selected date instead of FullCalendar's inferred current range.
    this._view=view;this._calendar?.changeView(VIEWS[view],this._selected);
  }
  _navigate(delta) {
    const date=DateTime.fromISO(this._selected,{zone:this._zone()}).plus(this._view==='month'?{months:delta}:this._view==='week'?{weeks:delta}:{days:delta});
    this._selected=date.toISODate();this._calendar?.gotoDate(this._selected);
  }
  _today() {this._selected=dayKey(new Date(),this._zone());this._calendar?.gotoDate(this._selected);}
  _toggle(entity) {const hidden=new Set(this._hidden);hidden.has(entity)?hidden.delete(entity):hidden.add(entity);this._hidden=hidden;this._applyEvents();}
  _openEvent(id) {this._detail=this._events.find(event=>event.id===id);this.updateComplete.then(()=>this.renderRoot.querySelector('dialog')?.showModal());}
  _closeDetail() {this.renderRoot.querySelector('dialog')?.close();this._detail=null;}
  _time(event) {if(event.allDay)return 'Весь день';return DateTime.fromMillis(event.startMs,{zone:this._zone()}).toFormat('HH:mm');}
  _dateTitle() {
    const day=DateTime.fromISO(this._selected,{zone:this._zone()}).setLocale(this._locale());
    if (this._view==='month') return day.toFormat('LLLL yyyy');
    if (this._view==='week') {const start=day.startOf('week');return `${start.toFormat('d LLL')} — ${start.plus({days:6}).toFormat('d LLL yyyy')}`;}
    return day.toFormat('cccc, d MMMM yyyy');
  }
  _agenda(key,label) {
    let events=eventsOnDay(this._events.filter(e=>!this._hidden.has(e.extendedProps.source)),key,this._zone());
    if(this._config.agenda_animation==='flight'){
      const departing=new Set([...this._agendaMotions.keys()].map(row=>row.dataset.key));
      events=events.filter(event=>unfinishedEvents([event],this._agendaClock).length || departing.has(`${key}:${event.id}`));
    }
    const failed=this._failed.filter(entity=>!this._hidden.has(entity));
    const warnings=this._sources.filter(source=>!this._hidden.has(source.entity)).flatMap(source=>calendarWarnings(this._statuses[source.entity],dayRange(key,this._zone()),this._zone()));
    const emptyMessage=failed.length?'События части календарей недоступны':warnings.includes('none')?'Нет покрытия части календарей':warnings.includes('partial')?'Неполное покрытие дня':warnings.length?'Нет событий в сохранённой копии':'Нет событий';
    return html`<section class="agenda-section"><h3>${label}</h3>${events.length?repeat(events,event=>event.id,event=>html`
      <div class="agenda-row" data-end=${event.endMs} data-key=${`${key}:${event.id}`}><button class="agenda-event ${this._config.agenda_animation==='none' && event.endMs<Date.now()?'past':''}" @click=${()=>this._openEvent(event.id)}>
        <span class="event-time">${this._time(event)}${event.allDay?nothing:html`<small>${DateTime.fromMillis(event.endMs,{zone:this._zone()}).toFormat('HH:mm')}</small>`}</span>
        <span class="event-copy" style=${`border-color:${event.extendedProps.color}`}><strong>${event.title}</strong><small>${this._name(event.extendedProps.source)}</small></span><ha-icon icon="mdi:chevron-right"></ha-icon>
      </button></div>`):html`<p class="empty">${this._loading?'Загружаю события…':emptyMessage}</p>`}</section>`;
  }
  _sourceStatus(source) {
    if(!this._range)return nothing;
    const status=this._statuses[source.entity],warnings=calendarWarnings(status,this._range,this._zone());
    if(!warnings.length)return nothing;
    const labels={failed:'Ошибка чтения',missing:'Нет локально',stale:'Устарело',partial:'Частичное покрытие',none:'Нет покрытия'};
    const last=status?.lastSuccessfulSync?DateTime.fromISO(status.lastSuccessfulSync,{zone:this._zone()}):null;
    return html`<small class="source-status" role="status">${warnings.map(code=>labels[code]).join(' · ')}${last?.isValid?html` · <time datetime=${status.lastSuccessfulSync} title="Последнее успешное локальное чтение">${last.toFormat('dd.LL HH:mm')}</time>`:nothing}</small>`;
  }
  _compactGrid() {
    const zone=this._zone(),day=DateTime.fromISO(this._selected,{zone});
    const first=this._view==='week'?day.startOf('week'):day;
    const days=Array.from({length:this._view==='week'?7:1},(_,i)=>first.plus({days:i}).toISODate());
    const visible=this._events.filter(event=>!this._hidden.has(event.extendedProps.source));
    const layout=occupiedTimeLayout(visible,days,zone,this._config.start_hour,this._config.end_hour,15);
    const allDayHeight=Math.max(...layout.columns.map(column=>column.allDay.length))*42;
    const format=ms=>DateTime.fromMillis(ms,{zone}).toFormat('HH:mm');
    const eventButton=(event,box)=>html`<button class="compact-event ${box?.height<2?'short':''}"
      style=${`--event-color:${event.extendedProps.color};${box?`top:${100*box.top/layout.rows.length}%;height:${100*box.height/layout.rows.length}%;left:${100*box.lane/box.lanes}%;width:${100/box.lanes}%`:''}`}
      aria-label=${`${event.title} · ${this._time(event)}${event.allDay?'':`–${format(event.endMs)}`} · ${this._name(event.extendedProps.source)}`}
      title=${`${event.title} · ${this._time(event)}${event.allDay?'':`–${format(event.endMs)}`}`}
      @click=${()=>this._openEvent(event.id)}>${box?.height<2?nothing:html`<small>${this._time(event)}${event.allDay?'':`–${format(event.endMs)}`}</small>`}<strong>${event.title}</strong></button>`;
    const warning=this._failed.some(entity=>!this._hidden.has(entity)) || this._sources.some(source=>!this._hidden.has(source.entity) && calendarWarnings(this._statuses[source.entity],dayRange(this._selected,zone),zone).length);
    return html`<div class="compact-scroll" aria-label="Сетка занятых часов" aria-busy=${String(this._loading)}>
      <div class="compact-columns ${layout.rows.length?'has-time':'no-time'}" style=${`--days:${days.length};--rows:${layout.rows.length};--all-day-height:${allDayHeight}px`}>
        <div class="compact-axis"><div class="compact-day-heading"></div>
          ${layout.columns.some(column=>column.allDay.length)?html`<div class="compact-all-day-label">Весь день</div>`:nothing}
          <div class="compact-hours">${layout.rows.map(row=>html`<div class="compact-hour">${row.label}</div>`)}</div>
        </div>
        ${layout.columns.map(column=>html`<section class="compact-day"><button class="compact-day-heading" aria-pressed=${String(column.key===this._selected)} @click=${()=>{this._selected=column.key;this._load();}}>${DateTime.fromISO(column.key,{zone}).setLocale(this._locale()).toFormat(this._view==='day'?'cccc':'ccc, d')}</button>
          ${layout.columns.some(item=>item.allDay.length)?html`<div class="compact-all-day">${column.allDay.map(event=>eventButton(event))}</div>`:nothing}
          <div class="compact-day-body">
            ${layout.rows.map(row=>html`<div class="compact-hour-line" aria-hidden="true"></div>`)}
            ${column.boxes.map(box=>eventButton(box.event,box))}
          </div>
        </section>`)}
      </div>
      ${!layout.rows.length?html`<p class="empty">${this._loading?'Загружаю события…':warning?'Нет доступных событий в сохранённых данных':layout.columns.some(column=>column.allDay.length)?'Нет событий с указанным временем':'Нет событий'}</p>`:nothing}
    </div>`;
  }
  _dialog() {
    const event=this._detail;if(!event)return nothing;
    return html`<dialog @cancel=${()=>{this._detail=null;}} @click=${e=>{if(e.target===e.currentTarget)this._closeDetail();}}>
      <header><h2>${event.title}</h2><button aria-label="Закрыть событие" @click=${this._closeDetail}><ha-icon icon="mdi:close"></ha-icon></button></header>
      <p class="source-name" style=${`color:${event.extendedProps.color}`}>${this._name(event.extendedProps.source)}</p>
      <p>${DateTime.fromMillis(event.startMs,{zone:this._zone()}).setLocale(this._locale()).toFormat('cccc, d MMMM yyyy')} · ${this._time(event)}${event.allDay?'':` — ${DateTime.fromMillis(event.endMs,{zone:this._zone()}).toFormat('HH:mm')}`}</p>
      ${event.extendedProps.location?html`<p><ha-icon icon="mdi:map-marker-outline"></ha-icon> ${event.extendedProps.location}</p>`:nothing}
      ${event.extendedProps.description?html`<p class="description">${event.extendedProps.description}</p>`:nothing}
    </dialog>`;
  }
  render() {
    if (!this._config)return nothing;
    const tomorrow=shiftDay(this._selected,1,this._zone());
    const compact=this._config.hide_empty_hours && this._view!=='month';
    return html`<ha-card><div class="workspace">
      <main><header class="calendar-header"><h2>${this._dateTitle()}</h2><nav aria-label="Дата календаря">
        <button aria-label="Предыдущий период" @click=${()=>this._navigate(-1)}><ha-icon icon="mdi:chevron-left"></ha-icon></button>
        <button @click=${this._today}>Сегодня</button><button aria-label="Следующий период" @click=${()=>this._navigate(1)}><ha-icon icon="mdi:chevron-right"></ha-icon></button></nav></header>
        <div class="sources" role="group" aria-label="Календари">${this._sources.map(source=>html`<button class="source" aria-pressed=${String(!this._hidden.has(source.entity))} @click=${()=>this._toggle(source.entity)}>
          <ha-icon icon=${this._hidden.has(source.entity)?'mdi:checkbox-blank-outline':'mdi:checkbox-marked'} style=${`color:${source.color}`}></ha-icon><span>${this._name(source.entity)}</span>${this._sourceStatus(source)}</button>`)}</div>
        ${this._failed.length?html`<div class="error" role="status">Не удалось загрузить: ${this._failed.map(entity=>this._name(entity)).join(', ')} <button @click=${this._load}>Повторить</button></div>`:nothing}
        ${this._inventoryFailed?html`<div class="error" role="status">Не удалось обновить список календарей <button @click=${this._load}>Повторить</button></div>`:nothing}
        ${!this._sources.length && !this._loading?html`<p class="empty">Нет подключённых календарей</p>`:nothing}
        <div class="view-switch" role="group" aria-label="Вид календаря">${Object.keys(VIEWS).map(view=>html`<button aria-pressed=${String(view===this._view)} @click=${()=>this._setView(view)}>${{day:'День',week:'Неделя',month:'Месяц'}[view]}</button>`)}</div>
        <div id="calendar" ?hidden=${compact} aria-label="Сетка календаря" aria-busy=${String(this._loading)}></div>
        ${compact?this._compactGrid():nothing}
      </main>
      <aside>
        <div class="agenda-scroll">${this._agenda(this._selected,this._selected===dayKey(new Date(),this._zone())?'Сегодня':DateTime.fromISO(this._selected,{zone:this._zone()}).setLocale(this._locale()).toFormat('d MMMM'))}
        ${this._agenda(tomorrow,`Следующий день · ${DateTime.fromISO(tomorrow,{zone:this._zone()}).setLocale(this._locale()).toFormat('d MMMM')}`)}</div>
      </aside></div>${this._dialog()}</ha-card>`;
  }
  getCardSize() {return 8;}
  getGridOptions() {return {columns:24,rows:8,min_columns:12,min_rows:6};}
  static getStubConfig(hass) {return {entities:Object.keys(hass.states).filter(entity=>entity.startsWith('calendar.')).slice(0,4),default_view:'day'};}
}

if (!customElements.get('belovodie-calendar-card')) customElements.define('belovodie-calendar-card',BelovodieCalendarCard);
window.customCards=window.customCards || [];
window.customCards.push({type:'belovodie-calendar-card',name:'Belovodie Calendar',description:'Day, week and month with a shared date, source filters and event details.'});
console.info(`Belovodie Calendar Card ${__VERSION__}`);
