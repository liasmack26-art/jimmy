#include <metal_stdlib>
#include <SwiftUI/SwiftUI_Metal.h>
using namespace metal;

// ---------- Rauschen ----------

static float hash21(float2 p) {
    p = fract(p * float2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

static float vnoise(float2 p) {
    float2 i = floor(p), f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i), b = hash21(i + float2(1, 0));
    float c = hash21(i + float2(0, 1)), d = hash21(i + float2(1, 1));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

static float fbm(float2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
        s += a * vnoise(p);
        p = p * 1.93 + float2(3.1, 1.7);
        a *= 0.5;
    }
    return s;
}

static float rockHeight(float2 p) {
    float2 w = float2(fbm(p * 0.8 + 7.0), fbm(p * 0.8 + 13.0));
    float h = fbm(p + w * 1.6);
    float ridge = 1.0 - abs(vnoise(p * 2.3 + 5.0) * 2.0 - 1.0);
    return h + 0.18 * ridge * ridge;
}

// ---------- Fels-Hintergrund (fast schwarz, nur angedeutet) ----------
// light: Lichtrichtung in Bildschirmkoordinaten (-1…1), Standard (-0.35, -0.9)
[[ stitchable ]] half4 rock(float2 pos, half4 color, float2 size, float2 light) {
    float sc = 1.0 / 170.0;
    float2 p = pos * sc;
    float e = 0.6 * sc * 2.0;
    float h = rockHeight(p);
    float hx = rockHeight(p + float2(e, 0));
    float hy = rockHeight(p + float2(0, e));
    float3 n = normalize(float3((h - hx) * 1.6, (h - hy) * 1.6, 1.6 * e * 3.0));
    float3 L = normalize(float3(light.x, light.y, 0.9));
    float dif = clamp(dot(n, L), 0.0, 1.0);
    float albedo = 0.010 + 0.016 * fbm(p * 1.7 + 11.0);
    float lit = albedo * (0.75 + 0.5 * dif);
    // weiches Licht aus der Lichtrichtung + Vignette
    float2 uv = pos / size;
    float2 lc = float2(0.5, 0.45) + light * float2(0.45, 0.35);
    float glow = exp(-dot(uv - lc, uv - lc) * 3.2) * 0.010;
    float vig = 1.0 - 0.55 * smoothstep(0.35, 0.95, length((uv - 0.5) * float2(1.0, 0.8)));
    float3 c = float3(lit * 0.95, lit * 0.99, lit * 1.08) + float3(0.55, 0.78, 1.0) * glow;
    c = c * vig + float3(0.012, 0.013, 0.015);
    return half4(half3(c), 1.0h);
}

// ---------- Jimmy-Kugel ----------
// size: Rahmen. lobes: 6 Auslenkungen (0…1). energy: Lautstärke. morph wird aus dem Seitenverhältnis
// berechnet: quadratisch = Kugel, breit = Island-Pille.
static float sdRoundBox(float2 p, float2 b, float r) {
    float2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

[[ stitchable ]] half4 orb(float2 pos, half4 color, float2 size, float time, device const float *lobes, int count, float energy) {
    float2 c = size * 0.5;
    float2 p = pos - c;
    float minS = min(size.x, size.y);
    float aspect = size.x / max(1.0, size.y);
    float morph = clamp((aspect - 1.0) / 1.2, 0.0, 1.0);

    // Kugel mit Ausbuchtungen in 6 Richtungen
    float r0 = minS * 0.5 * 0.80;
    float th = atan2(p.y, p.x);
    float d = 0.0;
    for (int i = 0; i < 6 && i < count; i++) {
        float ang = -1.5707963 + float(i) * 1.0471976 + 0.2 * sin(time * 0.7 + float(i));
        float k = max(0.0, cos(th - ang));
        d += lobes[i] * pow(k, 6.0);
    }
    d += 0.012 * sin(th * 3.0 + time * 1.3) * (0.3 + energy);
    float sdSphere = length(p) - r0 * (1.0 + 0.24 * d * (1.0 - morph));

    // Pille (Island)
    float2 hb = size * 0.5 - 1.0;
    float sdPill = sdRoundBox(p, hb, min(hb.x, hb.y));
    float sd = mix(sdSphere, sdPill, morph);

    float R = mix(r0, minS * 0.5, morph);
    float alpha = clamp(0.5 - sd, 0.0, 1.0);
    float3 ice = float3(0.612, 0.863, 1.0);

    // außen: weiches Eis-Glühen
    float outer = exp(min(0.0, -sd) / max(4.0, R * 0.18)) * (0.10 + 0.25 * energy) * (1.0 - morph * 0.6);
    if (sd > 0.0) {
        return half4(half3(ice * outer), half(outer));
    }

    float2 q = p / max(1.0, R);
    float depth = clamp(-sd / max(1.0, R), 0.0, 1.0);
    // dunkles Glas
    float3 col = float3(0.018, 0.022, 0.028);
    // Licht innen: wandert langsam, pulsiert mit der Stimme
    float2 lp = float2(0.12 * sin(time * 0.6), 0.10 * cos(time * 0.5)) * (1.0 - morph);
    float inner = exp(-dot(q - lp, q - lp) * mix(2.6, 6.0, morph)) * (0.55 + 0.9 * energy);
    float swirl = fbm(q * 2.2 + float2(time * 0.25, -time * 0.18));
    col += ice * inner * (0.55 + 0.45 * swirl) * (1.0 - morph * 0.75);
    // Linsenrand (Fresnel), heller auf der Lichtseite oben links
    float rim = pow(1.0 - depth, 6.0);
    float side = 0.55 + 0.45 * dot(normalize(p + 0.0001), normalize(float2(-0.5, -0.85)));
    col += (float3(0.9, 0.96, 1.0) * 0.55 * side + ice * 0.35) * rim;
    // Innenreflexion gegenüber
    col += ice * 0.12 * pow(1.0 - depth, 3.0) * (1.0 - side);
    // Glanzpunkt
    float2 sp = q - float2(-0.38, -0.42);
    col += float3(1.0) * exp(-dot(sp, sp) * 38.0) * 0.55 * (1.0 - morph);
    return half4(half3(col * alpha), half(alpha));
}
