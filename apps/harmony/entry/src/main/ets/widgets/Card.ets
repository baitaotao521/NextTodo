import {
  AcrossBar, BadgeView, Bar, Block, CardView, DayGroup, DayHead, DueRow, DueTone, Mark, MonthDay, MonthPage, MonthView, MonthWeek, RowTone,
  TaskRow, TimelineView, TimeRow, Tone, WeekDay, WeekView,
} from './View';

/** Above a day's number in the “月历” card. */
const DAY_TOP = 2;

/** How far the content keeps from the card's sides, and from its top. */
const EDGE = 14;
const TOP = 10;

/** Where the title starts: the circle, and the space after it. */
const CIRCLE = 36;

/** The time grid's hours' column: as wide as `20:00` in bold, and its margin. */
const GUTTER = 34;

let storage = new LocalStorage();

/** The page of the cards of every kind (docs/harmonyos.md#小组件): it draws what the app's process or the
 * extension worked out. Each part is drawn in the light colours and in the dark ones, the two over each
 * other, each as opaque as `in_light` and `in_dark` say, which the system has as it is light or dark: nothing
 * may be running to draw the card again as it turns. They do the same when tapped, the one on top taking the
 * tap. */
@Entry(storage)
@Component
struct Card {
  @LocalStorageProp('view') view: string = '';
  /** The day picked on the “一周” card. */
  @State picked: string = '';
  /** How many months the “月历” card was turned from this one, on the day `turnedOn`: past it, this one again. */
  @State turned: number = 0;
  @State turnedOn: string = '';

  /** Opens the app at `url`, `nexttodo://…`, as it opens links. */
  open(url: string): void {
    postCardAction(this, { action: 'router', abilityName: 'EntryAbility', params: { url: url } });
  }

  complete(complete: string): void {
    postCardAction(this, { action: 'call', abilityName: 'EntryAbility', params: { method: 'complete', complete: complete } });
  }

  /** 休 or 班's colours on `d`, the circle's and the letter's, as it is `picked` or not. */
  holidayOf(d: DayHead, dark: boolean, picked: boolean): string[] {
    const tone = dark ? d.dark : d.light;
    return (picked ? tone.picked : tone.holiday) ?? [];
  }

  /** Which of the months of `m` the “月历” card shows. */
  shownOf(m: MonthView): number {
    return this.turnedOn === m.today ? Math.max(0, Math.min(m.months.length - 1, m.at + this.turned)) : m.at;
  }

  /** The calendar's month view on `page`: on today in this month, else on the first. */
  calendarOf(m: MonthView, page: MonthPage): string {
    return `nexttodo://calendar/month/${page.first === m.months[m.at].first ? m.today : page.first}`;
  }

  turn(m: MonthView, to: number): void {
    this.turnedOn = m.today;
    this.turned = to - m.at;
  }

  /** The day picked of the week `w`: today until another is, or once the one picked is past. */
  dayOf(w: WeekView): WeekDay {
    return w.days.find((d) => d.date === this.picked) ?? w.days.find((d) => d.date === w.today) ?? w.days[0];
  }

  // Built afresh each time the view changes, keyed by it: a builder's arguments are taken once.
  build() {
    Stack() {
      ForEach(this.view === '' ? [] : [this.view], (view: string) => {
        this.card(JSON.parse(view) as CardView)
      }, (view: string) => view)
    }
    .width('100%')
    .height('100%')
  }

  @Builder
  card(v: CardView) {
    Stack() {
      Column().width('100%').height('100%').backgroundColor(v.light.background).opacity($r('app.float.in_light'))
      Column().width('100%').height('100%').backgroundColor(v.dark.background).opacity($r('app.float.in_dark'))
      Column() {
        if (v.month !== undefined && v.month.months.length > 1) {
          // Its own header, which turns the months.
        } else if (v.title !== undefined || v.refresh || v.add) {
          Stack() {
            Column() {
              this.header(v, v.light)
            }.opacity($r('app.float.in_light'))
            Column() {
              this.header(v, v.dark)
            }.opacity($r('app.float.in_dark'))
          }
          .width('100%')
          .height(v.title !== undefined ? 46 : 36)
        } else {
          Blank().width('100%').height(TOP).onClick(() => this.open(v.opens))
        }
        if (v.note !== undefined) {
          this.note(v, v.note)
        } else if (v.week !== undefined) {
          this.week(v, v.week)
        } else if (v.timeline !== undefined) {
          this.timeline(v, v.timeline)
        } else if (v.month !== undefined) {
          this.month(v, v.month)
        } else if (v.days !== undefined) {
          this.groups(v, v.days, v.oneLine, v.more)
        } else {
          List() {
            ForEach(v.rows ?? [], (row: TaskRow, i: number) => {
              ListItem() {
                Stack() {
                  Column() {
                    this.task(v, v.light, row.light, row, i, false)
                  }.opacity($r('app.float.in_light'))
                  Column() {
                    this.task(v, v.dark, row.dark, row, i, true)
                  }.opacity($r('app.float.in_dark'))
                }
              }
            }, (row: TaskRow) => row.complete)
            if (v.more !== undefined) {
              this.moreItem(v, v.more, EDGE + CIRCLE, (v.rows ?? []).length > 0)
            }
          }
          .width('100%')
          .layoutWeight(1)
          .scrollBar(BarState.Off)
          .edgeEffect(EdgeEffect.None)
        }
        if (v.told !== undefined) {
          Stack() {
            Column() {
              this.told(v, v.told, v.light)
            }.opacity($r('app.float.in_light'))
            Column() {
              this.told(v, v.told, v.dark)
            }.opacity($r('app.float.in_dark'))
          }
          .width('100%')
        }
      }
      .width('100%')
      .height('100%')
    }
    .width('100%')
    .height('100%')
  }

  @Builder
  header(v: CardView, t: Tone) {
    Row() {
      Text(v.title ?? '')
        .fontSize(17 * v.scale)
        .fontWeight(FontWeight.Bold)
        .fontColor(t.text)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .layoutWeight(1)
        .height('100%')
        .padding({ left: EDGE })
        .onClick(() => this.open(v.opens))
      if (v.refresh) {
        SymbolGlyph($r('sys.symbol.arrow_2_circlepath'))
          .fontSize(20)
          .fontColor([t.secondary])
          .height('100%')
          .padding({ left: 6, right: v.add ? 6 : EDGE })
          .onClick(() => postCardAction(this, { action: 'message', params: { refresh: true } }))
      }
      if (v.add) {
        SymbolGlyph($r('sys.symbol.plus'))
          .fontSize(22)
          .fontColor([t.secondary])
          .height('100%')
          .padding({ left: 6, right: EDGE })
          // The “一周” card's adds to the day picked, in the calendar, and the “时间轴” card's to today.
          .onClick(() => this.open(v.week !== undefined ? `nexttodo://calendar/week/${this.dayOf(v.week).date}?add` :
            v.timeline !== undefined ? `nexttodo://calendar/time/${v.timeline.today}?add` :
            v.month !== undefined ? `nexttodo://calendar/month/${v.month.today}?add` : 'nexttodo://page/?add'))
      }
    }
    .width('100%')
    .height('100%')
    .padding({ top: v.title !== undefined ? TOP : 0 })
  }

  /** In place of a list, the rest of the card: tapped, it opens the app. */
  @Builder
  note(v: CardView, note: string) {
    Stack() {
      Column() {
        this.noteText(v, note, v.light)
      }.opacity($r('app.float.in_light'))
      Column() {
        this.noteText(v, note, v.dark)
      }.opacity($r('app.float.in_dark'))
    }
    .width('100%')
    .layoutWeight(1)
  }

  /** The “一周” card below its header: the days, and the one picked's tasks, built afresh as another day is
   * picked, as the view is. */
  @Builder
  week(v: CardView, w: WeekView) {
    ForEach([this.dayOf(w)], (d: WeekDay) => {
      Stack() {
        Column() {
          this.days(v, w.days, w.today, d.date, v.light, false)
        }.opacity($r('app.float.in_light'))
        Column() {
          this.days(v, w.days, w.today, d.date, v.dark, true)
        }.opacity($r('app.float.in_dark'))
      }
      .width('100%')
      if (d.note !== undefined) {
        Stack() {
          Column() {
            this.dayTitle(v, d.title, false, v.light)
          }.opacity($r('app.float.in_light'))
          Column() {
            this.dayTitle(v, d.title, false, v.dark)
          }.opacity($r('app.float.in_dark'))
        }
        .width('100%')
        this.note(v, d.note)
      } else {
        this.groups(v, d.groups, d.oneLine, d.more)
      }
    }, (d: WeekDay) => d.date)
  }

  @Builder
  noteText(v: CardView, note: string, t: Tone) {
    Text(note)
      .fontSize(14)
      .fontColor(t.secondary)
      .width('100%')
      .height('100%')
      .align(Alignment.TopStart)
      .padding({ left: EDGE, right: EDGE, top: 12 })
      .onClick(() => this.open(v.opens))
  }

  /** A task the “接下来” card lists, the `i`th; one ticked off shown done while it is being completed. The
   * circle completes it; the rest of the row opens it. */
  @Builder
  task(v: CardView, t: Tone, r: RowTone, row: TaskRow, i: number, dark: boolean) {
    Column() {
      if (i > 0) {
        Divider().strokeWidth(1).color(t.divider).margin({ left: EDGE + CIRCLE, right: EDGE })
      }
      Row() {
        Stack() {
          this.circle(row.ticked, false, r.mark, r.onMark)
        }
        .width(EDGE + CIRCLE)
        .height('100%')
        .padding({ left: EDGE })
        .align(Alignment.Start)
        .onClick(() => {
          if (!row.ticked) {
            this.complete(row.complete);
          }
        })
        Column() {
          Row() {
            // The title's, the badges at most half of it, as the app's: what comes after keeps its width.
            Row() {
              Text(row.title)
                .fontSize(15 * v.scale)
                .fontColor(row.ticked ? t.done : row.doneToday ? t.secondary : t.text)
                .decoration({ type: row.ticked ? TextDecorationType.LineThrough : TextDecorationType.None })
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis })
                .layoutWeight(1)
              if (row.step !== undefined && !v.narrow) {
                Text(row.step).fontSize(12 * v.scale).fontColor(t.secondary).maxLines(1).margin({ left: 6 })
              }
              this.badges(v, row.badges, dark)
            }
            .layoutWeight(1)
            if (v.oneLine && row.meta !== '') {
              Text(row.meta).fontSize(12 * v.scale).fontColor(r.meta).maxLines(1).margin({ left: 8 })
            }
            if (v.oneLine && !v.narrow && row.late !== undefined) {
              Text(row.late).fontSize(12 * v.scale).fontColor(r.late).fontWeight(FontWeight.Medium).maxLines(1).margin({ left: 6 })
            }
          }
          .width('100%')
          if (!v.oneLine && (row.meta !== '' || row.late !== undefined)) {
            Row() {
              Text(row.meta)
                .fontSize(12 * v.scale)
                .fontColor(r.meta)
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis })
                .layoutWeight(1)
              if (row.late !== undefined) {
                Text(row.late).fontSize(12 * v.scale).fontColor(r.late).fontWeight(FontWeight.Medium).maxLines(1).margin({ left: 6 })
              }
            }
            .width('100%')
            .margin({ top: 2 })
          }
        }
        .layoutWeight(1)
        .height('100%')
        .justifyContent(FlexAlign.Center)
        .padding({ right: EDGE })
        .onClick(() => this.open(`nexttodo://task/${row.task}`))
      }
      .width('100%')
      .height((v.oneLine ? 34 : 50) * v.scale)
    }
  }

  /** A task's circle: filled and ticked while it is being completed; dashed for one that can't be. */
  @Builder
  circle(ticked: boolean, dashed: boolean, mark: string, onMark: string) {
    if (ticked) {
      Column().width(22).height(22).borderRadius(11).backgroundColor(mark)
      SymbolGlyph($r('sys.symbol.checkmark')).fontSize(14).fontColor([onMark])
    } else {
      Column().width(22).height(22).borderRadius(11).border({ width: 2, color: mark, style: dashed ? BorderStyle.Dashed : BorderStyle.Solid })
    }
  }

  /** The days of the “日程” card, or a day of the “一周” card's, `oneLine` or not; then how many `more`
   * there are. */
  @Builder
  groups(v: CardView, groups: DayGroup[], oneLine: boolean, more?: string) {
    List() {
      ForEach(groups, (day: DayGroup) => {
        ListItem() {
          Stack() {
            Column() {
              this.dayTitle(v, day.title, day.overdue, v.light)
            }.opacity($r('app.float.in_light'))
            Column() {
              this.dayTitle(v, day.title, day.overdue, v.dark)
            }.opacity($r('app.float.in_dark'))
          }
        }
        ForEach(day.rows, (row: DueRow, i: number) => {
          ListItem() {
            Stack() {
              Column() {
                this.due(v, v.light, row.light, row.circle?.light, row, i, oneLine, false)
              }.opacity($r('app.float.in_light'))
              Column() {
                this.due(v, v.dark, row.dark, row.circle?.dark, row, i, oneLine, true)
              }.opacity($r('app.float.in_dark'))
            }
          }
        }, (row: DueRow) => `${row.task} ${row.later !== undefined}`)
      }, (day: DayGroup) => day.title)
      if (more !== undefined) {
        this.moreItem(v, more, EDGE, false)
      }
    }
    .width('100%')
    .layoutWeight(1)
    .scrollBar(BarState.Off)
    .edgeEffect(EdgeEffect.None)
  }

  /** `今天` over the tasks due today; `已逾期` in red. */
  @Builder
  dayTitle(v: CardView, title: string, overdue: boolean, t: Tone) {
    Text(title)
      .fontSize(12 * v.scale)
      .fontWeight(FontWeight.Bold)
      .fontColor(overdue ? t.overdue : t.primary)
      .maxLines(1)
      .width('100%')
      .padding({ left: EDGE, right: EDGE, top: 10 * v.scale, bottom: 2 })
      .onClick(() => this.open(v.opens))
  }

  /** The badges plugins put after a task's title (docs/design/plugins/runtime.md), as the app's: each its text in its colour
   * on a faint ground of it; after a title taking the rest of its row, at its end, at most half of that, the rest cut
   * off. */
  @Builder
  badges(v: CardView, badges: BadgeView[], dark: boolean) {
    if (badges.length > 0) {
      Row() {
        ForEach(badges, (b: BadgeView) => {
          Text(b.text)
            .fontSize(12 * v.scale)
            .fontWeight(FontWeight.Medium)
            .fontColor(dark ? b.dark.text : b.light.text)
            .backgroundColor(dark ? b.dark.ground : b.light.ground)
            .borderRadius(5)
            .padding({ left: 6 * v.scale, right: 6 * v.scale, top: 1, bottom: 1 })
            .margin({ left: 6 })
            .maxLines(1)
            .flexShrink(0)
        }, (b: BadgeView, i: number) => `${i}`)
      }
      .constraintSize({ maxWidth: '50%' })
      .clip(true)
    }
  }

  /** A task due on its day, the `i`th of it, and when; with a circle `m` on the “一周” card, which completes
   * it, as the “接下来” card's. The rest of it, the line above it too, opens the task. */
  @Builder
  due(v: CardView, t: Tone, r: DueTone, m: Mark | undefined, row: DueRow, i: number, oneLine: boolean, dark: boolean) {
    Column() {
      if (i > 0) {
        Divider().strokeWidth(1).color(t.divider).margin({ left: EDGE, right: EDGE })
      }
      Row() {
        if (row.circle !== undefined && m !== undefined) {
          Stack() {
            this.circle(row.circle.ticked, row.circle.dashed, m.mark, m.onMark)
          }
          .width(EDGE + CIRCLE)
          .height(CIRCLE)
          .padding({ left: EDGE })
          .align(Alignment.Start)
          .onClick(() => {
            if (row.circle?.complete !== undefined) {
              if (!row.circle.ticked) {
                this.complete(row.circle.complete);
              }
            } else {
              this.open(`nexttodo://task/${row.task}`);
            }
          })
        }
        Column() {
          Row() {
            Row() {
              Text(row.title)
                .fontSize(15 * v.scale)
                .fontColor(row.circle?.ticked ? t.done : r.text)
                .decoration({ type: row.circle?.ticked ? TextDecorationType.LineThrough : TextDecorationType.None })
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis })
                .layoutWeight(1)
              this.badges(v, row.badges, dark)
            }
            .layoutWeight(1)
            if (row.later !== undefined && !v.narrow) {
              Text(row.later).fontSize(12 * v.scale).fontColor(r.secondary).maxLines(1).margin({ left: 6 })
            }
            if (row.time !== undefined) {
              Text(row.time).fontSize(12 * v.scale).fontColor(r.time).maxLines(1).margin({ left: 8 })
            }
          }
          .width('100%')
          if (row.folder !== undefined) {
            Text(row.folder).fontSize(12 * v.scale).fontColor(r.secondary).maxLines(1).width('100%')
          }
        }
        .layoutWeight(1)
        .padding({ left: row.circle === undefined ? EDGE : 0, right: EDGE, top: (oneLine ? 6 : 8) * v.scale, bottom: (oneLine ? 6 : 8) * v.scale })
        .onClick(() => this.open(`nexttodo://task/${row.task}`))
      }
      .width('100%')
    }
  }

  /** The seven days `heads` of the “一周” card, the day `picked` filled, or of the “时间轴” card, after the
   * hours' column: what day of the week, its number, 休 or 班, and a dot for each of up to three tasks due on
   * it. A day tapped is picked, or opens the time grid on it. */
  @Builder
  days(v: CardView, heads: DayHead[], today: string, picked: string, t: Tone, dark: boolean) {
    Row() {
      if (v.timeline !== undefined) {
        Column().width(GUTTER * v.scale).alignSelf(ItemAlign.Stretch).onClick(() => this.open(v.opens))
      }
      ForEach(heads, (d: DayHead) => {
        Column() {
          Text(d.weekday).fontSize(12 * v.scale).fontColor(t.secondary).maxLines(1)
          Stack() {
            if (d.date === picked) {
              Column().width('100%').height('100%').borderRadius(10).backgroundColor(t.primary)
            }
            Column() {
              Text(d.number)
                .fontSize(15 * v.scale)
                .fontColor(d.date === picked ? t.onPrimary : d.date === today ? t.primary : t.text)
                .fontWeight(d.date === today ? FontWeight.Bold : FontWeight.Normal)
              Row({ space: 3 }) {
                ForEach((dark ? d.dark : d.light).dots, (dot: string) => {
                  Column().width(4).height(4).borderRadius(2).backgroundColor(d.date === picked ? t.onPrimary : dot)
                })
              }
              .height(7)
              .padding({ top: 3 })
            }
            if (d.holiday !== undefined) {
              Column() {
                Text(d.holiday)
                  .fontSize(8 * v.scale)
                  .fontWeight(FontWeight.Bold)
                  .fontColor(this.holidayOf(d, dark, d.date === picked)[1])
                  .backgroundColor(this.holidayOf(d, dark, d.date === picked)[0])
                  .borderRadius(8 * v.scale)
                  .padding({ left: 2.5 * v.scale, right: 2.5 * v.scale, top: 0.5, bottom: 0.5 })
              }
              .width('100%')
              .height('100%')
              .alignItems(HorizontalAlign.End)
              .padding({ top: 2, right: 2 })
            }
          }
          .width('100%')
          .height((v.week !== undefined ? 40 : 32) * v.scale)
          .margin({ top: 2 })
        }
        .layoutWeight(1)
        .padding(2)
        .onClick(() => {
          if (v.week !== undefined) {
            this.picked = d.date;
          } else {
            this.open(`nexttodo://calendar/time/${d.date}`);
          }
        })
      }, (d: DayHead) => d.date)
    }
    .width('100%')
    .padding({ left: 4, right: 4 })
  }

  /** The “时间轴” card below its header: the days, and their hours, a row each. */
  @Builder
  timeline(v: CardView, tl: TimelineView) {
    Stack() {
      Column() {
        this.days(v, tl.days, tl.today, '', v.light, false)
      }.opacity($r('app.float.in_light'))
      Column() {
        this.days(v, tl.days, tl.today, '', v.dark, true)
      }.opacity($r('app.float.in_dark'))
    }
    .width('100%')
    List() {
      ForEach(tl.rows, (r: TimeRow) => {
        ListItem() {
          Stack() {
            Column() {
              this.timeRow(v, tl, r, v.light, false)
            }.opacity($r('app.float.in_light'))
            Column() {
              this.timeRow(v, tl, r, v.dark, true)
            }.opacity($r('app.float.in_dark'))
          }
        }
      }, (r: TimeRow) => r.label)
    }
    .width('100%')
    .layoutWeight(1)
    .scrollBar(BarState.Off)
    .edgeEffect(EdgeEffect.None)
  }

  /** An hour, or what is due with no time: its label, which opens the time grid, as the title does; and a
   * cell for each day, empty to add to it, at the hour, or with the block of what is due then. */
  @Builder
  timeRow(v: CardView, tl: TimelineView, r: TimeRow, t: Tone, dark: boolean) {
    Row() {
      Text(r.label)
        .fontSize(10 * v.scale)
        .fontColor(r.now ? t.primary : t.secondary)
        .fontWeight(r.now ? FontWeight.Bold : FontWeight.Normal)
        .maxLines(1)
        .textAlign(TextAlign.End)
        .width(GUTTER * v.scale)
        .height('100%')
        .align(Alignment.TopEnd)
        .padding({ right: 4, top: 2 })
        .onClick(() => this.open(v.opens))
      ForEach(r.cells, (c: Block | null, i: number) => {
        Stack() {
          if (c !== null) {
            Text(c.text)
              .fontSize(10 * v.scale)
              .fontWeight(c.bold ? FontWeight.Bold : FontWeight.Medium)
              .fontColor((dark ? c.dark : c.light).text)
              .maxLines(c.lines)
              .textOverflow({ overflow: TextOverflow.Clip })
              .textAlign(TextAlign.Center)
              .width('100%')
              .height('100%')
              .padding({ left: 4, right: 4 })
              .borderRadius(6)
              .backgroundColor(c.outline ? Color.Transparent : (dark ? c.dark : c.light).ground)
              .border({ width: c.outline ? 1 : 0, color: (dark ? c.dark : c.light).ground })
              .margin(1)
          }
        }
        .layoutWeight(1)
        .height('100%')
        .backgroundColor(tl.days[i].date === tl.today ? t.todayColumn : Color.Transparent)
        .onClick(() => {
          const date = tl.days[i].date;
          if (c === null) {
            this.open(`nexttodo://calendar/time/${date}?add` + (r.hour === undefined ? '' : `&at=${r.hour}`));
          } else {
            this.open(c.task === undefined ? `nexttodo://calendar/time/${date}` : `nexttodo://task/${c.task}`);
          }
        })
      }, (c: Block | null, i: number) => `${i}`)
    }
    .width('100%')
    .height((r.hour === undefined ? 22 : 40) * v.scale)
    .padding({ left: 4, right: 4 })
    .border({ width: { top: r.hour === undefined ? 0 : 1 }, color: t.divider })
  }

  /** The “月历” card below its header, or with its own: the month shown, built afresh as another is, as the
   * view is. */
  @Builder
  month(v: CardView, m: MonthView) {
    ForEach([this.shownOf(m)], (i: number) => {
      if (m.months.length > 1) {
        Stack() {
          Column() {
            this.monthHeader(v, m, i, v.light)
          }.opacity($r('app.float.in_light'))
          Column() {
            this.monthHeader(v, m, i, v.dark)
          }.opacity($r('app.float.in_dark'))
        }
        .width('100%')
        .height(38)
      }
      Stack() {
        Column() {
          this.weeks(v, m, m.months[i], v.light, false)
        }.opacity($r('app.float.in_light'))
        Column() {
          this.weeks(v, m, m.months[i], v.dark, true)
        }.opacity($r('app.float.in_dark'))
      }
      .width('100%')
      .layoutWeight(1)
    }, (i: number) => `${i}`)
  }

  /** `‹ 11月 ›`, which turn through the months and open the calendar on it, `今天` back to this month from
   * another, red `逾期 3` when anything is, which opens it on today, and the buttons. The arrow that goes
   * nowhere, faint, opens the calendar as the title does. */
  @Builder
  monthHeader(v: CardView, m: MonthView, i: number, t: Tone) {
    Row() {
      Text('‹')
        .fontSize(20 * v.scale)
        .fontColor(i > 0 ? t.text : t.done)
        .width(EDGE + 14)
        .height('100%')
        .textAlign(TextAlign.Center)
        .padding({ left: EDGE - 4 })
        .onClick(() => i > 0 ? this.turn(m, i - 1) : this.open(this.calendarOf(m, m.months[i])))
      Text(m.months[i].title)
        .fontSize(17 * v.scale)
        .fontWeight(FontWeight.Bold)
        .fontColor(t.text)
        .maxLines(1)
        .height('100%')
        .onClick(() => this.open(this.calendarOf(m, m.months[i])))
      Text('›')
        .fontSize(20 * v.scale)
        .fontColor(i < m.months.length - 1 ? t.text : t.done)
        .width(28)
        .height('100%')
        .textAlign(TextAlign.Center)
        .padding({ right: 10 })
        .onClick(() => i < m.months.length - 1 ? this.turn(m, i + 1) : this.open(this.calendarOf(m, m.months[i])))
      if (i !== m.at) {
        Text($r('app.string.today'))
          .fontSize(13 * v.scale)
          .fontWeight(FontWeight.Medium)
          .fontColor(t.primary)
          .maxLines(1)
          .height('100%')
          .padding({ left: 2, right: 4 })
          .onClick(() => this.turn(m, m.at))
      }
      Text(m.overdue ?? '')
        .fontSize(12 * v.scale)
        .fontWeight(FontWeight.Medium)
        .fontColor(t.overdue)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Clip })
        .layoutWeight(1)
        .height('100%')
        .padding({ left: 4, right: 4 })
        .onClick(() => this.open(m.overdue !== undefined ? `nexttodo://calendar/month/${m.today}` : this.calendarOf(m, m.months[i])))
      if (v.refresh) {
        SymbolGlyph($r('sys.symbol.arrow_2_circlepath'))
          .fontSize(20)
          .fontColor([t.secondary])
          .height('100%')
          .padding({ left: 6, right: v.add ? 6 : EDGE })
          .onClick(() => postCardAction(this, { action: 'message', params: { refresh: true } }))
      }
      if (v.add) {
        SymbolGlyph($r('sys.symbol.plus'))
          .fontSize(22)
          .fontColor([t.secondary])
          .height('100%')
          .padding({ left: 6, right: EDGE })
          .onClick(() => this.open(`nexttodo://calendar/month/${m.today}?add`))
      }
    }
    .width('100%')
    .height('100%')
    .padding({ top: 6, bottom: 2 })
  }

  /** The weekdays, then the month's weeks, a line above each. */
  @Builder
  weeks(v: CardView, m: MonthView, page: MonthPage, t: Tone, dark: boolean) {
    Column() {
      Row() {
        ForEach(m.weekdays, (w: string) => {
          Text(w).fontSize(11 * v.scale).fontColor(t.secondary).textAlign(TextAlign.Center).layoutWeight(1)
        }, (w: string) => w)
      }
      .width('100%')
      .height(14 * v.scale)
      .onClick(() => this.open(this.calendarOf(m, page)))
      ForEach(page.weeks, (week: MonthWeek) => {
        Stack({ alignContent: Alignment.TopStart }) {
          Row() {
            ForEach(week.days, (d: MonthDay) => {
              this.monthDay(v, m, page, d, t, dark)
            }, (d: MonthDay) => d.date)
          }
          .width('100%')
          .height('100%')
          ForEach(week.across, (s: AcrossBar) => {
            this.acrossBar(v, page, s, dark)
          }, (s: AcrossBar) => `${s.lane} ${s.a}`)
        }
        .width('100%')
        .layoutWeight(1)
        .border({ width: { top: 1 }, color: t.divider })
      }, (week: MonthWeek) => week.days[0].date)
    }
    .width('100%')
    .height('100%')
    .padding({ bottom: 4 })
  }

  /** A task across days, over the days of its week: from the first of them there to the last, as wide as they are, its
   * title from the left; rounded and a margin in where it starts or ends, square and to the edge where it goes on
   * from the week before or into the next. A tap goes through to the day under it, as in the app. */
  @Builder
  acrossBar(v: CardView, page: MonthPage, s: AcrossBar, dark: boolean) {
    Row() {
      Text(s.bar.text)
        .fontSize(10 * v.scale)
        .fontWeight(FontWeight.Medium)
        .fontColor((dark ? s.bar.dark : s.bar.light).text)
        .decoration({ type: s.bar.done ? TextDecorationType.LineThrough : TextDecorationType.None })
        .backgroundColor((dark ? s.bar.dark : s.bar.light).ground)
        .borderRadius({ topLeft: s.starts ? 4 : 0, bottomLeft: s.starts ? 4 : 0, topRight: s.ends ? 4 : 0, bottomRight: s.ends ? 4 : 0 })
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Clip })
        .width('100%')
        .height(page.lane)
        .padding({ left: 3, right: 3 })
        .hitTestBehavior(HitTestMode.None)
    }
    .position({ x: `${s.a / 7 * 100}%`, y: DAY_TOP + page.number + s.lane * page.lane })
    .width(`${(s.b - s.a + 1) / 7 * 100}%`)
    .padding({ left: s.starts ? 1 : 0, right: s.ends ? 1 : 0 })
    .hitTestBehavior(HitTestMode.None)
  }

  /** A day: its number, today's in a disc; what is written with it and 休 or 班; under the lanes it keeps for the
   * tasks across days, its titles, how many more, or dots. All of it opens the calendar on that day. */
  @Builder
  monthDay(v: CardView, m: MonthView, page: MonthPage, d: MonthDay, t: Tone, dark: boolean) {
    Column() {
      Row() {
        Text(d.number)
          .fontSize(12 * v.scale)
          .fontWeight(d.date === m.today ? FontWeight.Bold : FontWeight.Medium)
          .fontColor(d.date === m.today ? t.onPrimary : (dark ? d.dark : d.light).number)
          .backgroundColor(d.date === m.today ? t.primary : Color.Transparent)
          .borderRadius(12 * v.scale)
          .padding({ left: d.date === m.today ? (d.number.length < 2 ? 4.5 : 1.5) * v.scale : 0,
            right: d.date === m.today ? (d.number.length < 2 ? 4.5 : 1.5) * v.scale : 0 })
        Text(d.text ?? '')
          .fontSize(8 * v.scale)
          .fontColor((dark ? d.dark : d.light).text)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Clip })
          .layoutWeight(1)
          .padding({ left: 2 })
        if (d.holiday !== undefined) {
          Text(d.holiday)
            .fontSize(8 * v.scale)
            .fontWeight(FontWeight.Bold)
            .fontColor(((dark ? d.dark : d.light).holiday ?? [])[1])
            .backgroundColor(((dark ? d.dark : d.light).holiday ?? [])[0])
            .borderRadius(8 * v.scale)
            .padding({ left: 2.5 * v.scale, right: 2.5 * v.scale, top: 0.5, bottom: 0.5 })
        }
      }
      .width('100%')
      .height(page.number)
      .padding({ left: 2, right: 2 })
      .margin({ bottom: d.lanes * page.lane })
      ForEach(d.bars, (b: Bar, k: number) => {
        Text(b.text)
          .fontSize(10 * v.scale)
          .fontWeight(FontWeight.Medium)
          .fontColor((dark ? b.dark : b.light).text)
          .decoration({ type: b.done ? TextDecorationType.LineThrough : TextDecorationType.None })
          .backgroundColor((dark ? b.dark : b.light).ground)
          .borderRadius(4)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Clip })
          .width('100%')
          .height(page.lane)
          .padding({ left: 3, right: 3 })
      }, (b: Bar, k: number) => `${k}`)
      if (d.more !== undefined) {
        Text(d.more).fontSize(9 * v.scale).fontColor(t.secondary).maxLines(1).padding({ left: 3, top: 1 })
      }
      if ((dark ? d.dark : d.light).dots.length > 0) {
        Row({ space: 3 }) {
          ForEach((dark ? d.dark : d.light).dots, (dot: string) => {
            Column().width(5).height(5).borderRadius(2.5).backgroundColor(dot)
          })
        }
        .padding({ top: 2 })
      }
    }
    .layoutWeight(1)
    .height('100%')
    .alignItems(HorizontalAlign.Start)
    .padding({ left: 1, right: 1, top: DAY_TOP })
    .clip(true)
    .backgroundColor(d.date === m.today ? t.todayColumn : Color.Transparent)
    .onClick(() => this.open(`nexttodo://calendar/month/${d.date}`))
  }

  /** Past the tasks listed, how many more there are, `indent` from the side, `divided` from them or not,
   * which opens the app. */
  @Builder
  moreItem(v: CardView, more: string, indent: number, divided: boolean) {
    ListItem() {
      Stack() {
        Column() {
          this.moreText(v, more, indent, divided, v.light)
        }.opacity($r('app.float.in_light'))
        Column() {
          this.moreText(v, more, indent, divided, v.dark)
        }.opacity($r('app.float.in_dark'))
      }
    }
  }

  @Builder
  moreText(v: CardView, more: string, indent: number, divided: boolean, t: Tone) {
    Column() {
      if (divided) {
        Divider().strokeWidth(1).color(t.divider).margin({ left: indent, right: EDGE })
      }
      Text(more)
        .fontSize(13 * v.scale)
        .fontColor(t.secondary)
        .maxLines(1)
        .width('100%')
        .height(34 * v.scale)
        .padding({ left: indent, right: EDGE })
    }
    .onClick(() => this.open(v.opens))
  }

  @Builder
  told(v: CardView, told: string, t: Tone) {
    Text(told)
      .fontSize(12)
      .fontColor(t.secondary)
      .maxLines(2)
      .width('100%')
      .padding({ left: EDGE, right: EDGE, top: 4, bottom: 8 })
      .onClick(() => this.open(v.opens))
  }
}
