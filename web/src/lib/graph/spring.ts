/**
 * A value that moves towards its target like a weight on a spring. The target can
 * change at any moment, which is what lets every animation be interrupted.
 */
export class Spring {
  target: number;
  velocity = 0;

  constructor(public value: number, private stiffness = 170, private damping = 19) {
    this.target = value;
  }

  jump(value: number): void {
    this.value = this.target = value;
    this.velocity = 0;
  }

  step(seconds: number): void {
    this.velocity += (this.stiffness * (this.target - this.value) - this.damping * this.velocity) * seconds;
    this.value += this.velocity * seconds;
    if (Math.abs(this.value - this.target) < 0.0015 && Math.abs(this.velocity) < 0.01) this.jump(this.target);
  }

  get resting(): boolean {
    return this.value === this.target && this.velocity === 0;
  }
}
