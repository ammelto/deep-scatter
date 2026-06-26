# How the Strewnfield Field-Predictor Is Trained

### A plain-mathematics white paper

**Overview.** We want, for a given cone of uncertainty, the probability map of where a meteorite's fragments could land — the picture you would get by painting the footprint of every possible trajectory and counting how often they overlap. That map is an average over infinitely many trajectories, and computing it fresh for every query is slow. Instead we train a small neural network to predict the map directly. This paper explains the training as simply as possible, in mathematics; the code is just bookkeeping for the equations below.

---

## 1. The map we actually want

Fix a cone $c$ (its center direction, azimuth spread, entry-angle range, speed, wind, and mass distribution). Each individual trajectory $\tau$ drawn from the cone scatters fragments on the ground, giving a normalized footprint $\rho_\tau(x)$ — where that one trajectory puts mass at location $x$.

The thing you described — paint all trajectories, accumulate the overlaps, normalize — is just the **average footprint over the cone**:

$$
P(x \mid c) \;=\; \mathbb{E}_{\tau \sim \pi(\tau \mid c)}\big[\rho_\tau(x)\big].
$$

This is a probability field: $P(x\mid c)\ge 0$ and $\int P(x\mid c)\,dx = 1$. Once the cone is fixed, it is a single fixed function — the "which trajectory" randomness has been averaged out. It is also an infinite average we do not want to recompute every time.

## 2. What the network outputs

The network $f$, with weights $\varphi$, reads the cone and returns a probability grid:

$$
\hat p = f_\varphi(c) = \mathrm{softmax}(z),\qquad z = \text{logits on a } 48\times48 \text{ grid}.
$$

So $\hat p_{ij}\ge 0$ and $\sum_{ij}\hat p_{ij}=1$ — a discrete version of $P(\cdot\mid c)$. The goal of training is simply

$$
\hat p \;\approx\; P(\cdot \mid c) \quad\text{for every cone } c.
$$

## 3. The target we can actually compute

We cannot average infinitely many trajectories, but we can sample a few. Draw $N$ trajectories from the cone, run the physics generator, drop each one's fragments into grid cells, and normalize the counts:

$$
p^\ast_{ij} \;=\; \frac{1}{N}\sum_{k=1}^{N}\big(\text{footprint of } \tau_k \text{ in cell } ij\big),
\qquad \tau_k \sim \pi(\tau\mid c).
$$

$p^\ast$ is a Monte-Carlo estimate of $P$. More samples make it sharper; fewer make it noisier. The one property that matters is that it is **unbiased**:

$$
\mathbb{E}[\,p^\ast\,] = P(\cdot\mid c).
$$

## 4. The loss: match two distributions

Both $p^\ast$ and $\hat p$ are distributions over the same grid, so we compare them with **cross-entropy** (equivalently, KL divergence):

$$
\mathcal{L}(c) \;=\; H(p^\ast,\hat p) \;=\; -\sum_{ij} p^\ast_{ij}\,\log \hat p_{ij}.
$$

Minimizing this pulls $\hat p$ toward $p^\ast$. (Since $\mathrm{KL}(p^\ast\,\|\,\hat p) = H(p^\ast,\hat p) - H(p^\ast)$ and the second term does not depend on the weights, minimizing cross-entropy *is* minimizing the KL divergence.)

It also has a plain meaning: **maximum likelihood**. Each simulated fragment landing is a draw from the true field; cross-entropy is the negative log-likelihood of those draws under the network's predicted distribution. Training makes the observed landings as likely as possible.

## 5. The gradient is just "prediction minus target"

For a softmax over logits $z$, the cross-entropy gradient is famously simple:

$$
\frac{\partial \mathcal{L}}{\partial z_{ij}} \;=\; \hat p_{ij} - p^\ast_{ij}.
$$

Each grid cell nudges the logits by exactly how much the prediction exceeds, or falls short of, the target. Backpropagation carries this signal through the decoder and the network body, and the optimizer updates the weights. That single line is the entire training signal — everything in code is its scaffolding.

## 6. Why cheap, noisy targets are enough

It is natural to worry that few-sample targets $p^\ast$ are too noisy to learn from. They are not, and the reason is exact. Cross-entropy is **linear** in the target $p^\ast$, so averaging over the sampling randomness moves the expectation inside:

$$
\mathbb{E}\big[\mathcal{L}(c)\big]
= -\sum_{ij}\mathbb{E}[p^\ast_{ij}]\,\log\hat p_{ij}
= -\sum_{ij}P_{ij}\,\log\hat p_{ij}
= H\big(P,\hat p\big).
$$

The noise washes out: in expectation you are training against the *true* field $P$, and the minimum sits exactly at $\hat p = P$. Equivalently, the gradient is unbiased,

$$
\mathbb{E}\big[\hat p - p^\ast\big] = \hat p - P.
$$

The consequence is the whole reason the method is cheap. You may use a **small $N$** — even one trajectory per cone per step, freshly resampled each time — and still converge to the correct field. The averaging that "paint everything" does up front, training performs for free across many steps.

## 7. What is *not* trained

Both the target and the prediction are built in a **canonical frame**: centered at the impact point and rotated so the cone's center direction points "up." The network therefore learns only the field's *shape*. The real-world placement — rotate by the azimuth $\alpha$, translate to the site — is applied afterward by a fixed formula with no weights, so no gradient flows through it.

Removing this rotation and translation from the learning problem is why a small network is enough: it never spends capacity on pose, only on shape.

## 8. Why this saves time

Read the network as a learned stand-in for the averaging operator

$$
c \;\longmapsto\; \mathbb{E}_{\tau\sim\pi(\tau\mid c)}\big[\rho_\tau\big].
$$

Training pays the sampling cost once, while building targets. Afterward, a brand-new cone gets its full probability field from a **single forward pass** — no trajectories sampled at query time. The cost moves from "every query" to "once, during training," amortized across all future queries.

## 9. Optional sharpening

Cross-entropy treats every wrong cell equally, ignoring how far off it is, which can make predictions look blurry. If needed, add a transport term that knows distance — an entropic optimal-transport (Sinkhorn) cost $W(p^\ast,\hat p)$:

$$
\mathcal{L}_{\text{total}} = H(p^\ast,\hat p) + \lambda\, W(p^\ast,\hat p).
$$

Keep $\lambda$ small. The cross-entropy term does the main work and preserves the unbiasedness of §6; the transport term, being nonlinear in the target, trades a little bias for sharper edges.

## 10. The training loop, in mathematics

Repeat until converged:

1. Draw a cone $c \sim \mathcal{D}$.
2. Sample trajectories $\tau_1,\dots,\tau_N \sim \pi(\cdot\mid c)$; render and accumulate their footprints; normalize $\to p^\ast(c)$ in the canonical frame.
3. Predict $\hat p = \mathrm{softmax}\big(f_\varphi(c)\big)$.
4. Loss $\mathcal{L} = H(p^\ast,\hat p)$ (plus optional $\lambda W$).
5. Gradient $\partial\mathcal{L}/\partial z = \hat p - p^\ast$; backpropagate to $\varphi$; take an AdamW step.

Apply the pose transform only when *using* the model, never during training.

---

**In one paragraph.** The field we want is an average of fragment footprints over all trajectories in a cone. We teach a network to output that average by maximum likelihood, comparing its predicted probability grid to a Monte-Carlo grid from the physics generator using cross-entropy. The gradient is exactly prediction-minus-target; because cross-entropy is linear in the target, cheap noisy Monte-Carlo maps give unbiased gradients toward the true field, so few samples suffice. Pose is stripped out into a fixed, weightless transform, keeping the network small, and the trained model replaces infinite sampling with a single forward pass.