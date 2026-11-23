"""Redraw the two original, non-functional key illustrations with Python 3."""
from math import cos, pi, sin
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "public"


def loop(radius, petals, phase):
    points = []
    for i in range(241):
        a = i * pi / 120
        r = radius + 4.8 * cos(petals * a + phase)
        points.append(f"{106 + r * cos(a):.1f},{113 + r * sin(a):.1f}")
    return "M" + " ".join(points) + "Z"


def draw(separate):
    if separate:
        ink, shade, mid, face, light = "#193c3c", "#426663", "#82a59a", "#c0d3bd", "#e3e9d6"
        bow = "M39 83 73 48Q77 44 83 44H136Q141 44 145 48L180 82Q184 86 184 92V131Q184 137 180 141L145 176Q141 180 135 180H81Q76 180 72 176L39 143Q34 138 34 132V94Q34 88 39 83Z"
        blade = "M135 90H203L210 95H366L381 107 372 119H351L343 129H326L318 119H307L299 134H284L278 124H262L254 132H241L231 118H202L194 136H135Z"
        angle, petals = -20, 8
    else:
        ink, shade, mid, face, light = "#6e301e", "#a55d38", "#d78d58", "#f0bb82", "#ffe2af"
        bow = "M106 43C140 43 158 59 174 81L182 91V132L166 151C151 170 131 181 105 181C64 181 34 152 34 112C34 72 66 43 106 43Z"
        blade = "M133 86H197L206 94H362L382 108 374 119H359L352 128H337L330 115H320L313 134H294L286 121H270L263 128H241L230 116H207L199 137H133Z"
        angle, petals = 22, 12
    hole = "M56 105a4.5 4.5 0 0 1 9 0v15a4.5 4.5 0 0 1-9 0Z"
    cut = lambda d, dx, dy, size: f'<use href="#{d}" transform="translate({dx} {dy})" fill="{size}"/>'
    relief = "".join(cut("blade", 0, n, shade) + cut("bow", 0, n, ink) for n in (7, 5, 3, 1))
    rosette = "".join(f'<use href="#lace" transform="rotate({n*360/petals/10:.3f} 106 113)"/>' for n in range(10))
    rays = "".join(f'<path d="M106 59v{4 if n%3 else 7}" transform="rotate({n*5} 106 113)"/>' for n in range(72))
    stripes = "".join(f'<path d="M199 {100+n*1.7}h{165-n%4*3}"/>' for n in range(9))
    name = "separate" if separate else "everyday"
    # The art is deliberately free of labels; the live page supplies the explanation.
    artwork = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 250" fill="none">
<defs>
  <path id="bow" d="{bow}{hole}" fill-rule="evenodd"/>
  <path id="blade" d="{blade}"/>
  <path id="lace" d="{loop(38, petals, 0)}"/>
  <pattern id="hatch" width="3.5" height="3.5" patternUnits="userSpaceOnUse" patternTransform="rotate(29)"><path d="M0 0v4" stroke="{ink}" stroke-width=".85"/></pattern>
  <clipPath id="grip"><use href="#bow" clip-rule="evenodd"/></clipPath>
</defs>
<g transform="rotate({angle} 210 120)">
  <g transform="translate(5 15)" fill="url(#hatch)" opacity=".27"><use href="#blade"/><use href="#bow"/></g>
  {relief}
  <use href="#blade" fill="{mid}" stroke="{ink}" stroke-width="1.7"/>
  <path d="M199 96h164l13 10H199Z" fill="{light}"/>
  <g stroke="{ink}" stroke-width=".7">{stripes}</g>
  <path d="M200 111h167l-4 3H199Z" fill="{ink}"/>
  <path d="M198 94v28m-3-31v36" stroke="{light}" stroke-width="1.8"/>
  <use href="#bow" fill="{face}" stroke="{ink}" stroke-width="1.8"/>
  <g clip-path="url(#grip)" fill="none">
    <use href="#bow" fill="url(#hatch)" opacity=".22"/>
    <use href="#bow" transform="translate(106 113) scale(.91) translate(-106 -113)" stroke="{ink}" stroke-width="2.2"/>
    <g stroke="{shade}" stroke-width="1.3">{rays}</g>
    <g stroke="{ink}" stroke-width=".72">{rosette}</g>
    <circle cx="106" cy="113" r="26" fill="{ink}" stroke="{light}" stroke-width="2.5"/>
    <circle cx="106" cy="113" r="22.7" stroke="{mid}" stroke-width=".9"/>
    <g stroke="{light}" stroke-width="2.25"><path d="m89 117 10-6 4 1 8-7 10-5m-33 22 11-7 5 1 8-7 10-5m-33 22 12-7 5 1 8-7 9-5"/></g>
    <path d="M158 87v47m4-46v44m4-41v38" stroke="{shade}" stroke-width="1.6"/>
  </g>
</g></svg>
'''
    (OUT / f"engraved-{name}.svg").write_text(artwork)


if __name__ == "__main__":
    draw(False)
    draw(True)
