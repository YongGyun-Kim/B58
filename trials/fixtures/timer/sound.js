// 알림음. 뒤에 있는 탭은 JavaScript 타이머가 늦어질 수 있어서
// 구간을 시작할 때 오디오 시계에 재생 시각을 예약한다.
(function (root) {
  const BEEP_SECONDS = 1;

  function createSound(AudioContextClass) {
    let context = null;
    let scheduled = null;

    function cancel() {
      scheduled?.stop();
      scheduled = null;
    }

    // 사용자의 클릭 안에서 호출해야 브라우저가 소리를 허용한다.
    function schedule(delayMs) {
      context ??= new AudioContextClass();
      context.resume();
      const startAt = context.currentTime + delayMs / 1000;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = 880;
      gain.gain.value = 0.3;
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(startAt);
      oscillator.stop(startAt + BEEP_SECONDS);
      scheduled = oscillator;
    }

    return { schedule, cancel };
  }

  if (typeof module !== "undefined") module.exports = { createSound };
  else root.createSound = createSound;
})(globalThis);
