import { type Debt, type MemberId, type Plan, type PlannedPayment, type Route } from '../money';
import { css, type RGB } from '../party/colours';
import { clamp, curve, lengthOf, mix, mixPoint, slice, type Point } from './geometry';
import { Spring } from './spring';

export interface Scene {
  /** Everyone in the party, starting with the person at the bottom. */
  people: { id: MemberId; colour: RGB }[];
  debts: Debt[];
  plan: Plan;
  showPlan: boolean;
  /** Amount that counts as typical, for choosing arrow widths. */
  typical: number;
  /** What to emphasise: a debt or payment, or certain people. */
  highlight: { arrow: string } | { people: MemberId[]; arrowsOf?: MemberId } | null;
}

interface Person { x: Spring; y: Spring; scale: Spring; colour: RGB }

/** A debt, or a payment in the plan. Only one kind is in view at a time. */
interface Arrow {
  from: MemberId;
  to: MemberId;
  width: Spring;
  /** How far it has grown out of the person who owes. */
  grown: Spring;
  dim: Spring;
  /** For payments: 0 follows the debts it clears, 1 goes straight to the payee. */
  merged: Spring;
}

/**
 * The part of a payment that follows one chain of debts. Strands are what is
 * drawn: with `merged` at 0 they lie exactly on the debts, and at 1 they form the
 * payment's arrow. That is how debts merge into payments with nothing fading. In a
 * swap the payment goes to someone else, so the end of the arrow swings over to them.
 */
interface Strand { arrow: Arrow | null; from: MemberId; to: MemberId; path: string[]; width: number }

/** An arrow that no longer exists, shortening into the person it pointed at. */
interface Leaving { from: MemberId; to: MemberId; path: string[]; width: number; merged: number; coin: boolean; progress: number }

interface Mark { dim: number; width: number; colour: RGB; line: Point[]; head: number; coin: Point | null }

/** How wide the circle of marbles is that the graph folds into. */
export const FOLDED = 52;

export const arrowKey = (from: MemberId, to: MemberId) => `${from}>${to}`;
const ends = (key: string) => key.split('>') as [MemberId, MemberId];
const mixColour = (a: RGB, b: RGB, t: number) => a.map((v, i) => mix(v, b[i]!, clamp(t))) as RGB;

/** Draws the arrows on a canvas and moves the marbles, which are ordinary buttons. */
export class Graph {
  /** The size of marbles in a small group, which everything else follows. */
  base = 26;
  radius = 26;
  /** Colour of arrows that are not emphasised. */
  quiet: RGB = [220, 220, 220];
  reducedMotion = false;

  #people = new Map<MemberId, Person>();
  #debts = new Map<string, Arrow>();
  #payments = new Map<string, Arrow>();
  #strands: Strand[] = [];
  #leaving = new Set<Leaving>();
  #loops = new Spring(0, 75, 13);
  #scene: Scene | null = null;
  #width = 0;
  #height = 0;
  #frame = 0;
  #last = 0;
  #paid: PlannedPayment | null = null;
  /** What is above the graph, where it folds into the corner. */
  #top = 0;
  #folded = false;
  /** 1 when shown in full, and 0 as a small circle of marbles. */
  #open = new Spring(1, 110, 19);
  /** Seconds since the last debt was cleared, while that is being celebrated. */
  #party: number | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private marbles: () => Iterable<HTMLElement>,
  ) {}

  destroy(): void {
    cancelAnimationFrame(this.#frame);
  }

  /** `top` is the part of the height that the graph only uses when folded. */
  resize(width: number, height: number, top: number): void {
    if (!width || (width === this.#width && height === this.#height && top === this.#top)) return;
    this.#width = width;
    this.#height = height;
    this.#top = top;
    this.#layout();
    for (const { x, y } of this.#people.values()) {
      x.jump(x.target);
      y.jump(y.target);
    }
    this.#start();
  }

  /** Gathers everyone into a small circle in the top right corner, or lets them out again. */
  fold(folded: boolean): void {
    if (folded === this.#folded) return;
    this.#folded = folded;
    this.#open.target = folded ? 0 : 1;
    this.#layout();
    this.#start();
  }

  /** Call just before the scene without this payment, so that marbles carry it. */
  pay(payment: PlannedPayment): void {
    this.#paid = payment;
  }

  bump(id: MemberId): void {
    const person = this.#people.get(id);
    if (person && !this.reducedMotion) person.scale.velocity += 6;
    this.#start();
  }

  show(scene: Scene): void {
    const first = !this.#scene;
    const cleared = Boolean(this.#scene?.debts.length) && !scene.debts.length;
    this.#scene = scene;
    this.radius = this.base * Math.sqrt(4 / Math.max(4, scene.people.length));
    this.#layout();

    const paid = this.#paid;
    this.#paid = null;
    if (paid) this.#carry(paid);
    this.#sync(this.#debts, scene.debts, !scene.showPlan, first);
    this.#sync(
      this.#payments,
      scene.plan.payments.map(({ from, to, amountCleared }) => ({ from, to, amount: amountCleared })),
      scene.showPlan, first, paid && arrowKey(paid.from, paid.to),
    );

    this.#strands = scene.plan.payments.flatMap((payment) => {
      const arrow = this.#payments.get(arrowKey(payment.from, payment.to))!;
      return payment.routes.map((route) => ({
        arrow, from: payment.from, to: payment.to, path: steps(route), width: this.#arrowWidth(route.amount),
      }));
    });
    for (const loop of scene.plan.loops) {
      const path = loop.map((debt) => arrowKey(debt.from, debt.to));
      this.#strands.push({ arrow: null, from: loop[0]!.from, to: loop[0]!.from, path, width: 0 });
    }
    this.#emphasise(scene);
    if (first) for (const spring of this.#springs()) spring.jump(spring.target);
    if (scene.debts.length) this.#party = null;
    else if (cleared && !this.reducedMotion && scene.people.length > 1) this.#party = 0;
    this.#start();
  }

  #carry(payment: PlannedPayment): void {
    const arrow = this.#payments.get(arrowKey(payment.from, payment.to));
    if (!arrow || this.reducedMotion) return;
    for (const route of payment.routes) {
      // The money goes to the person paid, even if the debt was to someone else.
      const merged = route.people.at(-1) === payment.to ? arrow.merged.value : 1;
      this.#leaving.add({
        from: payment.from, to: payment.to, path: steps(route), coin: true, progress: 0, merged,
        width: mix(this.#arrowWidth(route.amount), arrow.width.value, clamp(arrow.merged.value)),
      });
    }
  }

  #sync(arrows: Map<string, Arrow>, debts: Debt[], visible: boolean, first: boolean, paid?: string | null): void {
    const thin = Math.min(1, Math.sqrt(14 / (debts.length || 1)));
    const keys = new Set<string>();
    for (const { from, to, amount } of debts) {
      const key = arrowKey(from, to);
      const width = this.#arrowWidth(amount) * thin;
      keys.add(key);
      let arrow = arrows.get(key);
      if (!arrow) {
        arrow = {
          from, to, width: new Spring(width, 200, 26), grown: new Spring(visible && !first ? 0 : 1, 70, 17),
          dim: new Spring(0, 200, 28), merged: new Spring(this.#scene!.showPlan ? 1 : 0, 75, 13),
        };
        arrow.grown.target = 1;
        arrows.set(key, arrow);
      }
      if (visible) arrow.width.target = width;
      else arrow.width.jump(width);
    }
    for (const [key, { from, to, width }] of arrows) {
      if (keys.has(key)) continue;
      arrows.delete(key);
      if (visible && key !== paid && !this.reducedMotion) {
        this.#leaving.add({ from, to, path: [key], width: width.value, merged: 1, coin: false, progress: 0 });
      }
    }
  }

  #layout(): void {
    const scene = this.#scene;
    if (!scene) return;
    const count = scene.people.length;
    const settled = !scene.debts.length;
    // When nobody owes anything, everyone gathers in the middle.
    const ring = count > 1 ? Math.max((count * 2.35 * this.radius) / (2 * Math.PI), this.radius * 1.45) : 0;
    const angleOf = (i: number) => Math.PI / 2 + (i / count) * Math.PI * 2;
    const [middle, centre] = this.#centre;
    const ids = new Set(scene.people.map((person) => person.id));
    for (const id of this.#people.keys()) if (!ids.has(id)) this.#people.delete(id);
    scene.people.forEach(({ id, colour }, i) => {
      const angle = angleOf(i);
      let person = this.#people.get(id);
      if (!person) {
        const [x, y] = this.#centre;
        person = { x: new Spring(x, 130, 14), y: new Spring(y, 130, 14), scale: new Spring(0, 220, 14), colour };
        this.#people.set(id, person);
      }
      person.colour = colour;
      const room = Math.max(0, (this.#height - this.#top) / 2 - this.base - 10);
      const [across, down] = this.#folded ? [this.#ring, this.#ring]
        : settled ? [ring, Math.min(ring, room)] : [this.#width / 2 - this.base - 8, room];
      person.x.target = middle + Math.cos(angle) * across;
      person.y.target = centre + Math.sin(angle) * down;
    });
  }

  #emphasise({ highlight, showPlan }: Scene): void {
    this.#loops.target = showPlan ? 1 : 0;
    const arrow = highlight && 'arrow' in highlight ? highlight.arrow : null;
    const arrowsOf = highlight && 'people' in highlight ? highlight.arrowsOf : undefined;
    for (const arrows of [this.#debts, this.#payments]) {
      for (const [key, a] of arrows) {
        a.dim.target = +(arrow ? key !== arrow : arrowsOf ? a.from !== arrowsOf && a.to !== arrowsOf : false);
      }
    }
    // An emphasised payment bends back along the debts it clears.
    for (const [key, a] of this.#payments) a.merged.target = showPlan && key !== arrow ? 1 : 0;

    const people = new Set(highlight && 'people' in highlight ? highlight.people : []);
    if (arrow) {
      ends(arrow).forEach((id) => people.add(id));
      if (showPlan) {
        const payment = this.#payments.get(arrow);
        for (const strand of this.#strands) {
          if (payment && strand.arrow === payment) strand.path.flatMap(ends).forEach((id) => people.add(id));
        }
      }
    }
    for (const [id, person] of this.#people) person.scale.target = people.size ? (people.has(id) ? 1.12 : 0.6) : 1;
  }

  #arrowWidth(amount: number): number {
    const size = Math.min(1.3, Math.sqrt(amount / (this.#scene!.typical || 1)));
    return (2.2 + size * 6.5) * (this.radius / 26) ** 0.75;
  }

  get #centre(): Point {
    return this.#folded ? [this.#width - FOLDED / 2 - 8, this.#top / 2] : [this.#width / 2, (this.#top + this.#height) / 2];
  }

  /** How far from the middle everyone is when folded. */
  get #ring(): number {
    return this.#people.size > 1 || (this.#scene?.people.length ?? 0) > 1 ? FOLDED / 2 - 10 : 0;
  }

  *#springs(): Iterable<Spring> {
    yield this.#loops;
    yield this.#open;
    for (const { x, y, scale } of this.#people.values()) yield* [x, y, scale];
    for (const arrows of [this.#debts, this.#payments]) {
      for (const { width, grown, dim, merged } of arrows.values()) yield* [width, grown, dim, merged];
    }
  }

  #start(): void {
    if (this.reducedMotion) for (const spring of this.#springs()) spring.jump(spring.target);
    if (this.#frame) return;
    this.#last = performance.now();
    this.#frame = requestAnimationFrame((now) => this.#tick(now));
  }

  #tick(now: number): void {
    const seconds = clamp((now - this.#last) / 1000, 0, 0.05);
    this.#last = now;
    const moving = [...this.#springs()].filter((spring) => !spring.resting);
    for (let left = seconds; left > 0; left -= 1 / 240) {
      for (const spring of moving) spring.step(Math.min(left, 1 / 240));
    }
    for (const arrow of this.#leaving) {
      arrow.progress += seconds / (arrow.coin ? 0.35 + 0.35 * arrow.path.length : 0.4);
      if (arrow.progress < 1) continue;
      this.#leaving.delete(arrow);
      const payee = this.#people.get(arrow.to);
      if (arrow.coin && payee) payee.scale.velocity += 6;
    }
    if (this.#party !== null && !this.#leaving.size) this.#celebrate(seconds);
    this.#draw();
    const busy = this.#leaving.size > 0 || this.#party !== null || [...this.#springs()].some((spring) => !spring.resting);
    this.#frame = busy ? requestAnimationFrame((next) => this.#tick(next)) : 0;
  }

  /** Once everyone has gathered, they hop in turn. The sparks are drawn with the rest. */
  #celebrate(seconds: number): void {
    const before = this.#party!;
    const now = before + seconds;
    const people = [...this.#people.values()];
    people.forEach((person, i) => {
      const at = GATHER + (i / people.length) * 0.3;
      if (before < at && now >= at) person.scale.velocity += 7;
    });
    this.#party = now < GATHER + SPARKS ? now : null;
  }

  #sparks(context: CanvasRenderingContext2D): void {
    const t = ((this.#party ?? 0) - GATHER) / SPARKS;
    if (t <= 0 || this.#folded) return;
    const colours = [...this.#people.values()].map((person) => person.colour);
    const count = Math.max(18, colours.length * 3);
    const [x, y] = this.#centre;
    for (let i = 0; i < count; i++) {
      // A little unevenly spaced, but the same every time.
      const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.12;
      const reach = mix(0.35, 0.75 + (i % 4) * 0.09, 1 - (1 - t) ** 3);
      context.fillStyle = css(colours[i % colours.length]!);
      context.beginPath();
      context.arc(x + Math.cos(angle) * reach * this.#width * 0.42, y + Math.sin(angle) * reach * (this.#height - this.#top) * 0.5,
        (5 + (i % 3) * 1.5) * (1 - t * t), 0, Math.PI * 2);
      context.fill();
    }
  }

  #draw(): void {
    const scale = devicePixelRatio || 1;
    const width = Math.round(this.#width * scale);
    const height = Math.round(this.#height * scale);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const context = this.canvas.getContext('2d')!;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, this.#width, this.#height);
    context.lineCap = context.lineJoin = 'round';

    this.#sparks(context);
    const marks = [...this.#strands, ...this.#leaving]
      .flatMap((strand) => strand.path.map((_, i) => this.#mark(strand, i)))
      .filter((mark) => mark !== null)
      .sort((a, b) => b.dim - a.dim);
    for (const mark of marks) paint(context, mark, this.radius);

    const open = clamp(this.#open.value);
    const small = Math.min(7, (this.#ring * Math.PI) / (this.#people.size || 1) || 11) / this.radius;
    for (const element of this.marbles()) {
      const person = this.#people.get(element.dataset.id ?? '');
      if (!person) continue;
      const { x, y, scale: size } = person;
      element.style.transform =
        `translate(${x.value - this.radius}px, ${y.value - this.radius}px) scale(${Math.max(0.05, size.value * mix(small, 1, open))})`;
    }
  }

  /** Works out how to draw the part of a strand that started as one debt. */
  #mark(strand: Strand | Leaving, i: number): Mark | null {
    const count = strand.path.length;
    const last = i === count - 1;
    const key = strand.path[i]!;
    const [from, to] = ends(key);
    const leaving = 'progress' in strand ? strand : null;
    const arrow = 'arrow' in strand ? strand.arrow : null;
    const debt = this.#debts.get(key);
    const a = this.#at(from);
    const b = this.#at(to);
    const start = this.#at(strand.from);
    const end = this.#at(strand.to);
    const colour = this.#people.get(from)?.colour;
    const payerColour = this.#people.get(strand.from)?.colour;
    if (!a || !b || !start || !end || !colour || !payerColour) return null;
    if (!leaving && !debt) return null;

    const loop = !leaving && !arrow;
    const merged = leaving ? leaving.merged : arrow ? arrow.merged.value : this.#loops.value;
    const m = clamp(merged);
    const along = curve(a, b, this.#centre);
    let line: Point[];
    if (loop) {
      const corners = strand.path.map((step) => this.#at(ends(step)[0])!);
      const middle = corners.reduce<Point>((sum, p) => [sum[0] + p[0] / count, sum[1] + p[1] / count], [0, 0]);
      line = along.map((point) => mixPoint(point, middle, merged));
    } else {
      const direct = curve(start, end, this.#centre, i / count, (i + 1) / count);
      line = along.map((point, j) => mixPoint(point, direct[j]!, merged));
    }

    // Strands keep their own colour until they have nearly met, as a blend looks muddy.
    let width: number;
    let dim = 0;
    let shown = 1;
    let gone = 0;
    const part = (progress: number) => clamp(progress * count - i);
    if (leaving) {
      width = leaving.width;
      gone = part(leaving.progress ** 2 * (3 - 2 * leaving.progress));
    } else if (arrow) {
      const apart = this.#scene!.showPlan ? mix(strand.width, arrow.width.value, m) : debt!.width.value;
      width = mix(apart, arrow.width.value, merged);
      dim = this.#scene!.showPlan ? arrow.dim.value : mix(debt!.dim.value, arrow.dim.value, m);
      shown = mix(debt!.grown.value, part(clamp(arrow.grown.value)), m);
    } else {
      width = debt!.width.value * (1 - m);
      dim = debt!.dim.value;
      shown = debt!.grown.value;
    }
    // Arrows thin out to nothing as the graph folds.
    const room = clamp((this.#open.value - 0.3) / 0.6);
    width *= room;
    if (width < 0.15 || shown < 0.02) return null;

    const size = this.radius / 26;
    const head = (loop ? 1 - m : mix(1, +last, m)) * (width * 0.9 + 3.5 * size * room) * 1.35;
    const gap = this.radius + 4 * size + 2;
    const length = lengthOf(line);
    const from0 = Math.max(gap * mix(1, +(i === 0), m), gone * length);
    const to0 = Math.min(length - gap * mix(1, +last, m), clamp(shown) * length) - head * 0.9;
    return {
      dim,
      width: width * mix(1, 0.45, clamp(dim)),
      colour: mixColour(loop ? colour : mixColour(colour, payerColour, (m - 0.75) / 0.25), this.quiet, dim),
      line: slice(line, from0, to0),
      head: head * mix(1, 0.5, clamp(dim)),
      coin: leaving?.coin && gone < 1 && (gone > 0 || i === 0) ? (slice(line, gone * length, length)[0] ?? null) : null,
    };
  }

  #at(id: MemberId): Point | null {
    const person = this.#people.get(id);
    return person ? [person.x.value, person.y.value] : null;
  }
}

/** Seconds for everyone to gather, and for the sparks after that. */
const GATHER = 0.4;
const SPARKS = 0.8;

const steps = (route: Route) => route.people.slice(1).map((to, i) => arrowKey(route.people[i]!, to));

function paint(context: CanvasRenderingContext2D, mark: Mark, radius: number): void {
  context.strokeStyle = context.fillStyle = css(mark.colour);
  const { line, head } = mark;
  if (line.length > 1) {
    context.lineWidth = mark.width;
    context.beginPath();
    line.forEach(([x, y], i) => (i ? context.lineTo(x, y) : context.moveTo(x, y)));
    context.stroke();
    if (head > 1) {
      const tip = line.at(-1)!;
      // Look back a little way, as the last two points can be almost the same.
      const back = line.findLast(([x, y]) => Math.hypot(tip[0] - x, tip[1] - y) >= 3) ?? line[0]!;
      context.save();
      context.translate(...tip);
      context.rotate(Math.atan2(tip[1] - back[1], tip[0] - back[0]));
      context.beginPath();
      context.moveTo(0, -head * 0.62);
      context.lineTo(head, 0);
      context.lineTo(0, head * 0.62);
      context.closePath();
      context.lineWidth = 1.5;
      context.fill();
      context.stroke();
      context.restore();
    }
  }
  if (mark.coin) {
    context.beginPath();
    context.arc(...mark.coin, radius * 0.42 + 1, 0, Math.PI * 2);
    context.fill();
  }
}
