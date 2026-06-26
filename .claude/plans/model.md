# Synthetic Strewnfields from Impact Sites — Mathematics

A **forward** generator. The estimator (inference doc §7–8) maps strewnfield → trajectory; this maps trajectory → strewnfield. The two close a loop: sample a trajectory from the uncertainty cone, push it through dark-flight physics to scatter fragments, and the resulting labeled field is exactly what an ML model learns to invert. Because the labels are drawn from the same priors the renderer assumes, the synthetic label distribution matches deployment, and the §7 PCA estimator becomes the analytic baseline the model must beat.

All formulas below were checked numerically; verified properties are flagged.

---

## 1. The cone as a bundle of trajectories

Anchored at an impact site (apex at the ENU origin), the uncertainty cone is the map

$$
\mathbf P(s,\alpha,\theta)=s\,\mathbf p_s(\alpha,\theta),\qquad
\mathbf p_s=\big(d\sin\alpha,\ d\cos\alpha,\ H\big),\quad d=H\cot\theta,
$$

over the parameter domain $s\in[0,1]$, $\alpha\in[0,2\pi)$, $\theta\in[\theta_{\min},\theta_{\max}]$. Its Jacobian columns separate *trajectory* from *uncertainty*:

$$
\frac{\partial\mathbf P}{\partial s}=\mathbf p_s
\quad(\textbf{a single trajectory: the velocity ray}),
$$
$$
\frac{\partial\mathbf P}{\partial\alpha}=s\,(d\cos\alpha,-d\sin\alpha,0),
\qquad
\frac{\partial\mathbf P}{\partial\theta}=-\frac{sH}{\sin^2\theta}\,(\sin\alpha,\cos\alpha,0).
$$

This formalizes the design hint: **fixing $(\alpha,\theta)$ and moving along $s$ traces one valid trajectory — its tangent $\partial_s\mathbf P$ is the trajectory.** The remaining two columns span the uncertainty tangent plane, and they are orthogonal to the trajectory in the informative direction:

$$
\Big\langle \tfrac{\partial\mathbf P}{\partial s},\tfrac{\partial\mathbf P}{\partial\alpha}\Big\rangle=0,
\qquad
\Big\langle \tfrac{\partial\mathbf P}{\partial\alpha},\tfrac{\partial\mathbf P}{\partial\theta}\Big\rangle=0 .
$$

*(Verified: $\langle\partial_s,\partial_\alpha\rangle=0$, $\langle\partial_\alpha,\partial_\theta\rangle=0$, while $\langle\partial_s,\partial_\theta\rangle\neq0$.)* So generating data = sampling coordinate curves of the cone, weighted by the prior measure $f(\alpha,\theta)=f_\alpha f_\theta$ from the inference doc §1.

---

## 2. Sampling a trajectory (the label)

For each synthetic field, draw the ground truth from the cone prior plus nuisances:

$$
\alpha\sim\mathrm U(0,2\pi),\quad
\theta\sim\text{TruncNormal}(\theta_0,\sigma;[\theta_{\min},\theta_{\max}]),\quad
v\sim\mathrm U(12,20)\,\text{km/s},\quad
H_b\sim\mathrm U(15,35)\,\text{km}.
$$

Incoming unit vector (up-range, up) and its **travel** direction (down-range, down):

$$
\hat{\mathbf d}=(\cos\theta\sin\alpha,\ \cos\theta\cos\alpha,\ \sin\theta),
\qquad \hat{\mathbf t}=-\hat{\mathbf d}.
$$

Burst point and launch velocity in ENU (origin = impact site):

$$
\mathbf b=\big(d_b\sin\alpha,\ d_b\cos\alpha,\ H_b\big),\quad d_b=H_b\cot\theta,
\qquad
\mathbf v_0=v\,\hat{\mathbf t}.
$$

**Apex = idealized impact point.** With no drag, wind, or gravity, the straight ray from $\mathbf b$ along $\mathbf v_0$ meets the ground exactly at the origin, since $\mathbf b+ (L/v)\mathbf v_0=\mathbf 0$ with $L=H_b/\sin\theta$. Drag, gravity and wind perturb the fragments off this point — so the field disperses around and up-range of the apex, and the apex is the natural label anchor.

---

## 3. Fragment population

**Count** $n\sim$ (e.g. discrete log-uniform on $[5,500]$).

**Masses — bounded Pareto**, $N(>m)\propto m^{-s}$ on $[m_{\min},m_{\max}]$ (fragmentation power law, $s\approx0.5$–$1$). Density and inverse-CDF sampler:

$$
f_M(m)=\frac{s\,m^{-s-1}}{m_{\min}^{-s}-m_{\max}^{-s}},
\qquad
m=\Big(m_{\min}^{-s}-U\big(m_{\min}^{-s}-m_{\max}^{-s}\big)\Big)^{-1/s},\ \ U\sim\mathrm U(0,1).
$$

*(Verified: sampled $N(>0.1)/N(>1.0)\approx7.6$ vs $10^{0.9}=7.9$.)*

**Ballistic coefficient.** Assign density $\rho_m$ (~3400 kg/m³ stony, ~7800 iron) and drag $C_d$. For a sphere, $m=\tfrac43\pi r^3\rho_m$, $A=\pi r^2$, so

$$
\beta=\frac{m}{C_d A}
=\frac{1}{C_d}\Big(\frac{4\rho_m}{3}\Big)^{2/3}\Big(\frac{m}{\pi}\Big)^{1/3}\ \propto\ \rho_m^{2/3}\,m^{1/3}.
$$

$\beta$ is the **only** channel through which mass affects the landing point. Quadratic-drag terminal velocity: $v_t=\sqrt{2\beta g/\rho_{\text{air}}}$.

---

## 4. Forward dark flight (physical model)

Each fragment integrates, from $(\mathbf b,\mathbf v_0)$ to ground $h=0$, under quadratic drag in an exponential atmosphere with wind $\mathbf w(h)$:

$$
\dot{\mathbf r}=\mathbf v,\qquad
\dot{\mathbf v}=-\frac{\rho_{\text{air}}(h)}{2\beta}\,\lVert\mathbf v-\mathbf w\rVert\,(\mathbf v-\mathbf w)+\mathbf g,
\qquad
\rho_{\text{air}}(h)=\rho_0\,e^{-h/H_s},
$$

with $\rho_0\approx1.225\,\text{kg/m}^3$, scale height $H_s\approx7.6$ km, $\mathbf g=(0,0,-g)$. Writing the drag with $1/\beta$ makes explicit that two fragments differing only in mass differ only through $\beta$. Integrate with RK4; the terminal position $\mathbf x_i=(E_i,N_i)$ at $h=0$ is fragment $i$'s landing point.

---

## 5. Closed-form surrogate — why the field is sorted and elongated

Replace quadratic drag with linear drag and constant density (relaxation time $\tau\propto\beta$). Then the dark-flight ODE is solved in closed form:

$$
\mathbf v(t)=\mathbf v_\infty+(\mathbf v_0-\mathbf v_\infty)e^{-t/\tau},
\qquad
\mathbf v_\infty=\mathbf w-g\tau\,\hat{\mathbf z},
$$
$$
\mathbf r(t)=\mathbf b+\mathbf v_\infty t+\tau(\mathbf v_0-\mathbf v_\infty)\big(1-e^{-t/\tau}\big),
$$

with fall time $t_f$ from $r_z(t_f)=0$. Two monotonicity results follow (both verified numerically), and together they produce the strewnfield's signature shape:

**Lemma 1 (mass sorting → elongation along $\alpha$).** The horizontal progress toward the apex is monotone increasing in $\tau$ (hence in $\beta$, hence in $m$):
$$
\tau\to\infty:\ (1-e^{-t_f/\tau})\to t_f/\tau\ \Rightarrow\ \text{ballistic, lands at the apex (max down-range);}
$$
$$
\tau\to 0:\ \text{horizontal motion frozen, lands at the burst footprint }\mathbf b_h\ (\text{max up-range}).
$$
Large fragments land **down-range**, small fragments **up-range**, fragments spread along the travel bearing — an ellipse whose major axis is the ground track of $\alpha$.

**Lemma 2 (wind → cross-range width).** The wind displacement is $\mathbf w\,t_f$ with fall time $t_f$ decreasing in $\tau$, so small fragments drift farther. *(Verified: at $\tau$ small the cross-wind drift was ~100× that at $\tau$ large.)* This sets the field's width and can bow it crosswind.

The forward model therefore manufactures exactly the structure the §7 estimator reads back: a mass-sorted ellipse oriented along $\alpha$. Forward and inverse are consistent by construction.

---

## 6. Placement on the globe

Convert each landing from ENU to geodetic about the impact-site coordinate $(\phi_1,\lambda_1)$ using the destination formula (inference doc §3), with horizontal distance $r_i=\lVert\mathbf x_i\rVert$ and bearing $\operatorname{atan2}(E_i,N_i)$. The raw synthetic field is the set $\{(\phi_i,\lambda_i,m_i)\}$ — or, for ML, the local set $\{(E_i,N_i,m_i)\}$.

---

## 7. Data-conditioned cones: ERA5 + fireball (the well-defined regime)

For the rare events carrying both a CNEOS fireball record and ERA5 coverage (ERA5 is global, hourly, 1940–present, so the atmosphere is always available once a fireball is dated and located), the cone stops being a prior and becomes a **measured posterior**: the entry direction is observed from the velocity vector, and the atmosphere that drives dark flight is *known* rather than sampled. The azimuth half-width collapses from $\pi$ to a propagated measurement uncertainty — typically a few degrees. This is the regime where we make the cone as tight as the physics allows.

### 7.1 Association and validation

Match a fireball $F$ to a meteorite $M$ when $|t_F-t_M|\le\delta_t$ and the fireball ground point lies within $\delta_x$ of the recovery centroid after allowing for dark-flight range. Confirm by forward-integrating the §4 ODE with the ERA5 atmosphere (7.2) from the fireball state to the ground: the predicted landing must fall near the recovery point. The residual $\mathbf r_{\text{res}}=\mathbf x_{\text{pred}}-\mathbf x_{\text{rec}}$ both validates the match and enters the error budget (7.5).

### 7.2 ERA5 → wind and density profiles (replaces the assumed atmosphere)

At the event time and location, interpolate ERA5 ($\approx0.25^\circ/31$ km, 137 model levels, hourly; bilinear in space, linear in time) to obtain per level $\ell$: horizontal wind $(u_\ell,v_\ell)$, temperature $T_\ell$, pressure $p_\ell$, specific humidity $q_\ell$, geopotential $\Phi_\ell$.

Geometric height from geopotential, and density from the ideal gas law with virtual temperature:

$$
h_\ell=\frac{R_e\,(\Phi_\ell/g_0)}{R_e-(\Phi_\ell/g_0)},\quad g_0=9.80665,
\qquad
T_{v,\ell}=T_\ell\,(1+0.6077\,q_\ell),\quad
\rho_\ell=\frac{p_\ell}{R_d\,T_{v,\ell}},\quad R_d=287.05 .
$$

The resulting $\mathbf w(h)=(u,v,0)$ and $\rho_{\text{air}}(h)$ are the **measured** profiles used in the §4 ODE, replacing $\rho_0e^{-h/H_s}$ and the sampled wind. This removes the largest modeling error in dark flight, since wind drift dominates small-fragment dispersion.

### 7.3 Fireball velocity → entry direction, with covariance

Rotate the CNEOS peak-brightness velocity to ENU at the event coordinate (inference doc §8, ECEF→ENU). The entry direction and its sensitivity to velocity error are

$$
\alpha=\operatorname{atan2}(v_E,v_N)+\pi,\qquad
\theta=\arcsin\frac{-v_U}{\lVert\mathbf v\rVert},
\qquad h=\sqrt{v_E^2+v_N^2},
$$
$$
\frac{\partial\alpha}{\partial v_E}=\frac{v_N}{h^2},\quad
\frac{\partial\alpha}{\partial v_N}=\frac{-v_E}{h^2},\quad
\frac{\partial\alpha}{\partial v_U}=0;
\qquad
\frac{\partial\theta}{\partial v_E}=\frac{v_Uv_E}{\lVert\mathbf v\rVert^2 h},\quad
\frac{\partial\theta}{\partial v_N}=\frac{v_Uv_N}{\lVert\mathbf v\rVert^2 h},\quad
\frac{\partial\theta}{\partial v_U}=\frac{-h}{\lVert\mathbf v\rVert^2}.
$$

With $J=\partial(\alpha,\theta)/\partial\mathbf v$ these two rows, the entry-direction covariance is

$$
\boxed{\ \Sigma_{\alpha\theta}=J\,\Sigma_v\,J^\top\ }
$$

*(Jacobian verified against finite differences.)* The marginal standard deviations are $\sigma_\alpha=\sqrt{(\Sigma_{\alpha\theta})_{11}}$, $\sigma_\theta=\sqrt{(\Sigma_{\alpha\theta})_{22}}$.

### 7.4 The posterior cone (Monte Carlo over joint uncertainty)

Linear propagation gives the Gaussian core; for the honest posterior, sample the joint input uncertainty and recompute:

- fireball state $\mathbf X_F^{(k)}\sim\mathcal N(\mathbf X_F,\Sigma_F)$ (velocity **and** position/altitude);
- atmosphere from the ERA5 **EDA ensemble** (10 members, $\approx0.5^\circ$, 3-hourly) or perturbations within its spread, $\{\mathbf w^{(k)},\rho^{(k)}\}$.

For each draw take $(\alpha_k,\theta_k)$ from the sampled velocity (7.3); where only a recovery point exists, refine by ERA5-driven dark-flight consistency (7.1). Circular statistics on $\{\alpha_k\}$ give the mean direction and resultant length $\bar R$, and the von Mises concentration:

$$
\hat\kappa\approx\frac{\bar R\,(2-\bar R^{2})}{1-\bar R^{2}},
\qquad
\Delta=z\,\sigma_{\text{circ}},\quad \sigma_{\text{circ}}\approx1/\sqrt{\hat\kappa}.
$$

The tuple $(\hat\alpha,\hat\kappa,\ \bar\theta,\sigma_\theta)$ **is** the cone, emitted with `confidence_tier = 1`, `spread_deg = 2\Delta`, feeding the renderer as a near-line and the §9 label head as a tight target.

### 7.5 Uncertainty budget

The two datasets sharpen complementary halves of the problem:

- **Entry direction $(\alpha,\theta)$** is set almost entirely by fireball velocity-direction error; ERA5 is negligible at trajectory altitudes. *Worked example:* isotropic $3\%$ per-component velocity error at $\lVert\mathbf v\rVert\approx19$ km/s gives $\sigma_\alpha\approx2.5^\circ$, $\sigma_\theta\approx1.7^\circ$ — a $2\sigma$ wedge $\Delta\approx5^\circ$, versus the $180^\circ$ prior. Sub-degree velocity precision drives $\Delta$ below $1^\circ$.
- **Fragment dispersion (field width)** is dominated by ERA5 wind uncertainty and the mass/$\beta$ spread, not by the entry direction. So the *cone* is made tight by the fireball, while the *field width* is made tight by ERA5.

### 7.6 Conditioned generation (gold-standard samples)

Running the §4–§6 generator with the ERA5 profiles and the fireball entry state — instead of sampled priors — yields a near-deterministic strewnfield whose only residual scatter is the propagated input uncertainty. These conditioned events are the highest-confidence anchors of the dataset: use them to calibrate the free physics parameters (§11) and to confirm that the prior-driven synthetic fields reproduce the same aspect-ratio and mass–distance statistics. They are few, but they pin the scale of everything else.

---

## 8. Recovery operator (the ML-critical step)

Real fields are a *biased, incomplete* sample: heavy stones are found preferentially, search concentrates near the expected fall line, terrain hides pieces. Model retention per fragment as

$$
p_{\text{keep}}(m,\mathbf x)=\sigma\!\big(a\ln m \;-\; b\,\operatorname{dist}(\mathbf x,\text{corridor})\;+\;c\,T(\mathbf x)\big),
\qquad \sigma(z)=\tfrac1{1+e^{-z}},
$$

with $T$ a terrain/visibility field. Keep fragment $i$ with probability $p_{\text{keep}}$. Then corrupt observations: coordinate jitter $\mathbf x_i\!\mathrel{+}=\!\mathcal N(0,\Sigma_{\text{pos}})$, mass noise $\ln m_i\!\mathrel{+}=\!\mathcal N(0,\sigma_m^2)$, and random mass dropouts (some records carry no mass). Training on complete fields and deploying on sparse biased ones is the dominant failure mode; this operator is the most important realism knob.

---

## 9. Labels, identifiability, and the uncertainty target

Each sample is features $X=\{(E_i,N_i,m_i)\}_{i=1}^{n'}$ (post-recovery, $n'\le n$) with label $y=(\alpha,\theta)$ and recorded nuisances $(v,H_b,n,\mathbf w,s,\text{recovery params})$. The generator is a stochastic forward operator $G:y\mapsto X$; inference approximates $G^{-1}$.

**Predict a distribution, not a point.** Degenerate fields carry little azimuth information — near-vertical entry ($\theta\to90^\circ$, near-circular blob), tiny $n'$, or strong crosswind that masks sorting — so the irreducible (aleatoric) uncertainty varies sample to sample. Train the azimuth head with a von Mises negative log-likelihood,

$$
\mathcal L(\alpha\mid\hat\alpha,\hat\kappa)=-\hat\kappa\cos(\alpha-\hat\alpha)+\ln\big(2\pi I_0(\hat\kappa)\big),
$$

predicting both mean $\hat\alpha$ and concentration $\hat\kappa$. The concentration maps directly to the renderer's wedge half-width,

$$
\Delta\approx z\cdot\sigma_{\text{circ}},\qquad \sigma_{\text{circ}}=\sqrt{-2\ln\!\big(I_1(\hat\kappa)/I_0(\hat\kappa)\big)}\ \approx\ 1/\sqrt{\hat\kappa}\ \ (\hat\kappa\!\gg\!1),
$$

so a confident field collapses the cone toward a line and a round/sparse field opens it — the ML output plugs straight into the Tier-2 cone.

**Architecture note.** $X$ is an unordered, variable-length set with mass as a channel, so a permutation-invariant DeepSets/PointNet encoder is the natural choice; rasterizing to a mass-density image for a CNN is the alternative.

---

## 10. Validity filter

Per generated field, recompute the inference-doc §7 statistics: principal eigenvalues $\lambda_1\ge\lambda_2$ of the spatial covariance and the mass–along-axis covariance $\operatorname{cov}(m,t)$. Accept as a "resolvable" sample when

$$
\frac{\lambda_1}{\lambda_2}\ge\eta\quad(\text{e.g. }\eta\approx3)
\quad\text{and}\quad
n'\ge n_{\min}\quad\text{and}\quad |\operatorname{cov}(m,t)|\ge \epsilon .
$$

Fields failing these are **not discarded** — they are routed to an explicit "ambiguous" bucket with a wide-$\Delta$ label, because they teach the model when to be uncertain. Silently dropping them biases the model toward overconfidence.

---

## 11. Calibration to real fields

Fit the free parameters $(C_d,\ \text{wind scale},\ s,\ m_{\min},m_{\max})$ so synthetic summary statistics match documented strewnfields — major:minor aspect ratio (commonly ~3:1 to 10:1) and the mass-vs-downrange slope. Reference fields with published mass–distance data: Park Forest, Sutter's Mill, Buzzard Coulee, Košice. Calibration target: synthetic aspect-ratio and slope distributions overlap the documented ones.

---

## 12. Pipeline and parameters

The prior-driven path (everyday case) and the data-conditioned path (overlap case) share the same forward core; they differ only in whether $(\alpha,\theta)$ and the atmosphere are sampled or measured:

$$
\underbrace{(\alpha,\theta,v,H_b)\sim\text{cone prior}}_{\text{label}\ \big/\ \S7\ \text{measured}}
\ \to\
\underbrace{\{m_i\}\sim\text{Pareto},\ \beta_i}_{\text{population}}
\ \to\
\underbrace{\text{dark-flight RK4}}_{\S4\ (\rho,\mathbf w:\ e^{-h/H_s}\ \big/\ \S7\ \text{ERA5})}
\ \to\
\underbrace{\text{ENU}\to\text{geodetic}}_{\S6}
\ \to\
\underbrace{p_{\text{keep}},\,\text{noise}}_{\S8}
\ \to\
\underbrace{\text{validity filter}}_{\S10}
\ \to\ (X,y).
$$

| Symbol | Meaning | Default / range |
|---|---|---|
| $\theta_0,[\theta_{\min},\theta_{\max}]$ | entry-angle prior | $45^\circ,\,[20^\circ,70^\circ]$ |
| $v$ | entry speed | $12$–$20$ km/s |
| $H_b$ | burst altitude | $15$–$35$ km |
| $n$ | fragment count | $5$–$500$ (log-uniform) |
| $s$ | Pareto mass slope | $0.5$–$1$ |
| $[m_{\min},m_{\max}]$ | mass bounds | $10^{-2}$–$10^{2}$ kg (per field) |
| $\rho_m$ | bulk density | $3400$ (stony) / $7800$ (iron) kg/m³ |
| $C_d$ | drag coefficient | $\approx1.0$ (tumbling) |
| $\rho_0,H_s$ | atmosphere | $1.225$ kg/m³, $7.6$ km |
| $g$ | gravity | $9.81$ m/s² |
| $\eta,n_{\min},\epsilon$ | validity thresholds | $3,\ 5,\ \cdot$ |
| $z$ | wedge confidence factor | $2$ |
| $R_d,g_0$ | gas constant, std gravity (ERA5) | $287.05$ J/kg·K, $9.80665$ m/s² |
| $\Sigma_v$ | fireball velocity covariance | $\sim(3\%\,\lVert v\rVert)^2$ per component |
| $\delta_t,\delta_x$ | association tolerances | $\sim1$ day, $\sim$ tens of km |
| EDA | ERA5 ensemble | 10 members, $0.5^\circ$, 3-hourly |