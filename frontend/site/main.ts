const film = document.querySelector<HTMLVideoElement>("#film")!;
const button = document.querySelector<HTMLButtonElement>("#sound")!;
const words = [...document.querySelectorAll<HTMLElement>("#words span")];
const times = words.map((w) => Number(w.dataset.at));
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

let said = 0;
function follow() {
  const now = film.currentTime;
  let count = 0;
  while (count < times.length && times[count] <= now) count++;
  if (count !== said) {
    for (let i = Math.min(count, said); i < Math.max(count, said); i++) words[i].classList.toggle("said", i < count);
    said = count;
  }
  if (!film.paused) requestAnimationFrame(follow);
}

function label() {
  button.textContent = film.paused ? (film.muted ? "Play with sound" : "Play") : film.muted ? "Turn on the sound" : "Pause";
}

film.addEventListener("play", follow);
film.addEventListener("seeked", follow);
for (const event of ["play", "pause", "volumechange"]) film.addEventListener(event, label);

button.addEventListener("click", () => {
  if (film.muted) {
    // Start over, so the first words are heard.
    film.muted = false;
    film.currentTime = 0;
    void film.play();
  } else if (film.paused) void film.play();
  else film.pause();
});
film.addEventListener("click", () => button.click());
document.querySelector("#words")!.addEventListener("click", (e) => {
  const word = (e.target as HTMLElement).closest<HTMLElement>("[data-at]");
  if (!word) return;
  film.currentTime = Number(word.dataset.at) + 0.01;
  void film.play();
});

let byHand = false;
film.addEventListener("pause", () => (byHand = !film.ended && !away));
let away = false;
new IntersectionObserver(([seen]) => {
  away = !seen.isIntersecting;
  if (away) film.pause();
  else if (!still && !byHand && film.muted) void film.play().catch(() => {});
}, { threshold: 0.25 }).observe(film);

const room = document.querySelector<HTMLElement>("#demo")!;
const near = new IntersectionObserver(([seen]) => {
  if (!seen.isIntersecting) return;
  near.disconnect();
  void import("./Demo.tsx").then((demo) => demo.start(room));
}, { rootMargin: "500px" });
// The editor waits for the first scroll, so the page itself opens light.
addEventListener("scroll", () => near.observe(room.parentElement!), { once: true, passive: true });
