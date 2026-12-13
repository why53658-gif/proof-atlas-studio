export const topics = [
  { id: "circle", name: "圆与四边形", area: "平面几何", description: "借助同弧圆周角和相似三角形，把弦长关系转化为可证明的比例。" },
  { id: "triangle", name: "三角形与角平分线", area: "平面几何", description: "追踪内角平分线、内心与外接圆之间的角和距离。" },
  { id: "inversion", name: "反演几何", area: "平面几何", description: "利用距离乘积不变和相似三角形，研究圆与直线的对应关系。" },
  { id: "area-ratios", name: "面积与线段比", area: "平面几何", description: "沿公共底边或公共高比较面积，确定分点的位置。" },
  { id: "inequality", name: "不等式", area: "代数", description: "为分式选择合适的放缩工具，并完整检查等号条件。" },
  { id: "polynomial", name: "多项式", area: "代数", description: "从已知函数值出发，用因式定理控制低次多项式。" },
  { id: "number", name: "整除与同余", area: "数论", description: "用带余除法化简最大公因数，再按剩余类分类。" },
  { id: "pigeonhole", name: "抽屉原理", area: "组合", description: "为对象寻找自然的分组方式，并构造恰好达到界限的例子。" },
  { id: "counting", name: "计数与双计数", area: "组合", description: "通过反射建立一一对应，或从两个方向数出同一批对象。" },
];

const s = (title, body) => ({ title, body });

const latex = String.raw;

export const examples = [
  {
    id: "atlas-ptolemy", title: "圆内接四边形的托勒密定理", topic: "circle", area: "平面几何", difficulty: "进阶",
    statement: latex`四边形 $ABCD$ 的四个顶点依次在同一圆上。证明两条对角线长度的乘积等于两组对边长度的乘积之和，即$$AC\cdot BD=AB\cdot CD+AD\cdot BC.$$`,
    method: "辅助线与相似三角形",
    answer: latex`$$AC\cdot BD=AB\cdot CD+AD\cdot BC.$$`,
    diagram: "ptolemy",
    steps: [
      s("在对角线上确定分点", latex`在 $\angle BAD$ 内作射线 $AK$，使 $\angle BAK=\angle CAD$，交 $BD$ 于 $K$。因 $0<\angle CAD<\angle BAD$，射线恰交线段 $BD$ 的内部。接下来分别求 $AC\cdot BK$ 和 $AC\cdot KD$。`),
      s(latex`用第一对相似三角形求 $AC\cdot BK$`, latex`因 $B,K,D$ 共线，$\angle ABK=\angle ABD$。$\angle ABD$ 与 $\angle ACD$ 都对弦 $AD$，且顶点 $B,C$ 在弦的同侧，故两角相等。再结合 $\angle BAK=\angle CAD$，得 $\triangle ABK\sim\triangle ACD$。因此$$\frac{BK}{CD}=\frac{AB}{AC},\qquad AC\cdot BK=AB\cdot CD.$$`),
      s(latex`用第二对相似三角形求 $AC\cdot KD$`, latex`从 $\angle BAD$ 中分别减去相等的 $\angle BAK$ 和 $\angle CAD$，得 $\angle KAD=\angle BAC$。又 $\angle ADK=\angle ADB=\angle ACB$，后两个角同对弦 $AB$。由此 $\triangle ADK\sim\triangle ACB$，得$$\frac{KD}{BC}=\frac{AD}{AC},\qquad AC\cdot KD=AD\cdot BC.$$`),
      s("合并两段", latex`将两个乘积等式相加。$K$ 在线段 $BD$ 内，故 $BK+KD=BD$，左边是 $AC\cdot(BK+KD)=AC\cdot BD$，从而得到所证等式。`),
    ],
    pitfall: latex`作角时应从 $AB$ 一侧量出 $\angle BAK$。相似式按顶点对应顺序书写，最后使用线段相加还需要 $K$ 位于 $B,D$ 之间。`,
  },
  {
    id: "atlas-arc-midpoint", title: "弧中点到内心的距离", topic: "triangle", area: "平面几何", difficulty: "入门",
    statement: latex`在三角形 $ABC$ 中，$I$ 为内心，射线 $AI$ 与外接圆再交于 $M$。证明 $M$ 到 $B,I,C$ 三点的距离相等。`,
    method: "同弧圆周角与等腰三角形", answer: latex`$MB=MI=MC$。`,
    steps: [
      s("确定弧中点", latex`记三个内角的度数为 $A,B,C$。由 $\angle BAM=\angle MAC$，两角所对的弦相等，故 $MB=MC$。$M$ 位于不含 $A$ 的弧 $BC$ 上。`),
      s(latex`求三角形 $BIM$ 的两个角`, latex`$I$ 在 $A,M$ 之间。在 $\triangle AIB$ 中，$\angle BIA=180^\circ-\frac{A+B}{2}$，故 $\angle BIM=\frac{A+B}{2}$。另一方面，$\angle CBM$ 与 $\angle CAM$ 同对弦 $CM$，均为 $\frac{A}{2}$。射线 $BI$ 和 $BM$ 位于 $BC$ 两侧，因此$$\angle IBM=\angle IBC+\angle CBM=\frac{B+A}{2}.$$`),
      s("由等角得等边", latex`$\triangle BIM$ 中 $\angle BIM=\angle IBM$，所以 $MB=MI$。结合 $MB=MC$，得到 $MB=MI=MC$。`),
    ],
    pitfall: latex`$\angle BIA$ 与 $\angle BIM$ 互补。在点 $B$ 处求角时要确认 $BI,BM$ 位于 $BC$ 哪一侧。`,
  },
  {
    id: "atlas-inversion", title: "过反演中心的圆变成什么", topic: "inversion", area: "平面几何", difficulty: "挑战",
    statement: latex`以 $O$ 为反演中心、$r$ 为反演半径。圆 $\Gamma$ 以 $OQ$ 为直径。对 $\Gamma$ 上每个异于 $O$ 的点 $P$，在射线 $OP$ 上取 $P'$，使 $OP\cdot OP'=r^2$。证明所有 $P'$ 恰好构成一条直线，并确定它的位置。`,
    method: "反演与直角三角形相似",
    answer: latex`取 $H$ 在射线 $OQ$ 上，使 $OH=\frac{r^2}{OQ}$。像集为过 $H$ 且垂直于 $OQ$ 的整条直线。`,
    steps: [
      s("先找一个确定的像点", latex`令 $OH=\frac{r^2}{OQ}$，则 $Q$ 的像恰为 $H$。猜想像集是过 $H$ 且垂直于 $OQ$ 的直线 $\ell$。`),
      s("证明每个像点都在线上", latex`当 $P\ne Q$ 时，$P$ 不在 $OQ$ 所在直线上。由 $OP\cdot OP'=OQ\cdot OH$ 得$$\frac{OQ}{OP}=\frac{OP'}{OH},\qquad \angle QOP=\angle P'OH.$$由两边成比例且夹角相等，$\triangle OQP\sim\triangle OP'H$。因 $OQ$ 是直径，$\angle OPQ=90^\circ$，故 $\angle OHP'=90^\circ$，即 $P'$ 在 $\ell$ 上。$P=Q$ 时亦成立。`),
      s("证明直线上的点都有原像", latex`任取 $X\in\ell$。若 $X=H$，则其原像为 $Q$。若 $X\ne H$，在射线 $OX$ 上取 $Y$ 使 $OX\cdot OY=r^2$。于是$$\frac{OQ}{OY}=\frac{OX}{OH},\qquad \angle QOY=\angle XOH.$$故 $\triangle OQY\sim\triangle OXH$。由 $\angle OHX=90^\circ$ 得 $\angle OYQ=90^\circ$，因此 $Y$ 在以 $OQ$ 为直径的圆上，且它的像为 $X$。`),
    ],
    pitfall: latex`轨迹题包括两个方向。相似三角形退化的点 $P=Q$ 或 $X=H$ 要单独处理，反演中心 $O$ 没有像。`,
  },
  {
    id: "atlas-cevian-ratio", title: "两条分线的交点在哪里", topic: "area-ratios", area: "平面几何", difficulty: "进阶",
    statement: latex`在三角形 $ABC$ 内，$D,E$ 分别在线段 $BC,CA$ 的内部，且 $BD:DC=2:3$，$CE:EA=1:2$。$AD$ 与 $BE$ 相交于 $P$。求 $AP:PD$。`,
    method: "同高与同底的面积比", answer: latex`$AP:PD=5:1$。`,
    steps: [
      s(latex`分配底边 $BC$ 上的面积`, latex`记 $[XYZ]$ 为 $\triangle XYZ$ 的面积。$\triangle PBD$、$\triangle PCD$ 对直线 $BC$ 的高相同，其面积比为 $2:3$。设两面积分别为 $2t,3t$，则 $[PBC]=5t$。`),
      s(latex`比较以 $BP$ 为公共底的三角形`, latex`$\triangle ABE$ 与 $\triangle CBE$ 以 $AE,CE$ 为底时共用从 $B$ 出发的高，面积比等于 $EA:EC=2:1$。再把 $BE$ 看作公共底，两三角形的高正是 $A,C$ 到直线 $BE$ 的距离，因此这两距离也成 $2:1$。$P$ 在 $BE$ 上，故 $[ABP]:[CBP]=2:1$，得 $[ABP]=10t$。`),
      s("把面积比还原为线段比", latex`$\triangle ABP$ 与 $\triangle DBP$ 的底 $AP,DP$ 同在 $AD$ 上，共用从 $B$ 出发的高，故$$AP:PD=[ABP]:[DBP]=10t:2t=5:1.$$`),
    ],
    pitfall: latex`$CE:EA$ 给的是 $1:2$，而求 $[ABP]:[CBP]$ 时用到 $EA:EC$，次序正好相反。`,
  },
  {
    id: "atlas-nesbitt", title: "三个分式的最小和", topic: "inequality", area: "代数", difficulty: "入门",
    statement: latex`设 $a,b,c$ 为正实数，且 $a+b+c=1$。
求下式的最小值，并确定等号条件。$$\frac{a^2}{b+c}+\frac{b^2}{c+a}+\frac{c^2}{a+b}$$`,
    method: "柯西不等式",
    answer: latex`最小值为 $\frac12$，恰在 $a=b=c=\frac13$ 时取得。`,
    steps: [
      s("把三个分母加起来", latex`三个分母都是正数，且 $(b+c)+(c+a)+(a+b)=2(a+b+c)=2$。`),
      s("应用分式形式的柯西不等式", latex`由柯西不等式，$$\begin{gathered}\frac{a^2}{b+c}+\frac{b^2}{c+a}+\frac{c^2}{a+b}\\\ge\frac{(a+b+c)^2}{(b+c)+(c+a)+(a+b)}=\frac12.\end{gathered}$$可对向量 $\left(\frac{a}{\sqrt{b+c}},\frac{b}{\sqrt{c+a}},\frac{c}{\sqrt{a+b}}\right)$ 与 $\left(\sqrt{b+c},\sqrt{c+a},\sqrt{a+b}\right)$ 使用柯西不等式得到这一形式。`),
      s("验证等号能取到", latex`等号要求$$\frac{a}{1-a}=\frac{b}{1-b}=\frac{c}{1-c}.$$对任意两项交叉相乘即得相应分子相等，故 $a=b=c=\frac13$。代回时每项为 $\frac16$，总和确为 $\frac12$。`),
    ],
    pitfall: "要同时说明下界和可达性。根式向量中的三个分母分别对应原式的三个不同分母。",
  },
  {
    id: "atlas-polynomial", title: "四个函数值确定第五项", topic: "polynomial", area: "代数", difficulty: "进阶",
    statement: latex`实系数多项式 $P$ 的次数不超过 $3$，且 $P(0)=1$，$P(1)=2$，$P(2)=4$，$P(3)=8$。求 $P(4)$。`,
    method: "逐次构造与因式定理", answer: latex`$P(4)=15$。`,
    steps: [
      s("先匹配前三个输入", latex`一次式 $1+x$ 在 $x=0$ 和 $x=1$ 时已给出正确值。在它上面加 $\frac{x(x-1)}{2}$，不会改变前两个值，又能在 $x=2$ 时把 $3$ 变为 $4$。记所得二次式为 $Q(x)$。`),
      s("利用次数限制", latex`$P-Q$ 在 $0,1,2$ 处为零，次数不超过 $3$，故存在实数 $k$，使$$P(x)-Q(x)=kx(x-1)(x-2).$$代入 $x=3$，得 $8-7=6k$，所以 $k=\frac16$。`),
      s("计算所求值", latex`$$P(4)=1+4+\frac{4\cdot3}{2}+\frac{4\cdot3\cdot2}{6}=1+4+6+4=15.$$`),
    ],
    pitfall: "前四个值与指数函数相同，只保证这四个输入的函数值相同。多项式的次数限制决定了下一项。",
  },
  {
    id: "atlas-gcd", title: "两个二次式的最大公因数", topic: "number", area: "数论", difficulty: "入门",
    statement: latex`对任意正整数 $n$，求 $n^2+n+1$ 与 $n^2+2n+3$ 的最大公因数，并说明它随 $n$ 如何变化。`,
    method: "辗转相除与同余分类",
    answer: latex`若 $n\equiv1\pmod{3}$，最大公因数为 $3$。其余情形为 $1$。`,
    steps: [
      s("先消去二次项", latex`后一个数减去前一个数恰得 $n+2$。对任意整数 $u,v$，$u$ 与 $v$ 的公因数集合和 $u$ 与 $v-u$ 的公因数集合相同，故所求等于 $\gcd(n^2+n+1,n+2)$。`),
      s("再消去一次项", latex`恒等式$$n^2+n+1=(n+2)(n-1)+3$$说明所求进一步化为 $\gcd(n+2,3)$。`),
      s("按模 3 的余数分类", latex`$3$ 是素数，故所得最大公因数为 $3$ 当且仅当 $3$ 整除 $n+2$，即 $n\equiv1\pmod{3}$。另外两类余数都对应最大公因数 $1$。`),
    ],
    pitfall: latex`“最大公因数整除 $3$”只给出候选值，仍须说明两种候选值各在什么条件下取得。`,
  },
  {
    id: "atlas-odd-part", title: "从一百个数中找到整除对", topic: "pigeonhole", area: "组合", difficulty: "进阶",
    statement: latex`从 $1$ 至 $100$ 的整数中选若干个不同的数。至少选多少个，才能保证其中存在两个数，使较小者整除较大者？`,
    method: "按奇数部分分类与界限构造", answer: latex`最少需要选 $51$ 个数。`,
    steps: [
      s("按唯一的奇数部分分组", latex`每个正整数都唯一写成 $2^km$，其中 $k$ 为非负整数、$m$ 为奇数。$1$ 至 $100$ 对应的 $m$ 有 $1,3,\ldots,99$，共 $50$ 种。`),
      s("证明选 51 个就足够", latex`将选出的数按 $m$ 分组，至少两个数在同一组。它们的形式为 $2^im$、$2^jm$，设 $i<j$，则较大者除以较小者等于整数 $2^{j-i}$。`),
      s("证明选 50 个仍可能失败", latex`选 $51,52,\ldots,100$，恰有 $50$ 个数。任意较小者的两倍至少为 $102$，已大于全部所选数，故它在所选数中没有严格大于自身的倍数。`),
    ],
    pitfall: latex`找到 $51$ 的充分性之后，还要用一个兼容所有条件的 $50$ 元集合证明其最小性。`,
  },
  {
    id: "atlas-lattice", title: "不越过对角线的格点路径", topic: "counting", area: "组合", difficulty: "挑战",
    statement: latex`从 $(0,0)$ 到 $(5,5)$，每步只能向右或向上走一个单位。全程满足 $y\le x$ 的路径有多少条？允许路径接触直线 $y=x$。`,
    method: "反射法与组合计数", answer: latex`共有 $42$ 条。`,
    steps: [
      s("数出全部路径", latex`不限制是否越线时，$10$ 步中恰有 $5$ 步向上，所以共有 $\binom{10}{5}=252$ 条。`),
      s("反射首次越线前的路径", latex`一条违例路径必有首次到达 $y=x+1$ 的格点。将起点到该点为止的所有上步、右步互换，后续步序保持原样。被反射的前缀原来比右步多一个上步，故整个新路径有 $6$ 个右步、$4$ 个上步，终点为 $(6,4)$。`),
      s("构造逆变换，再作减法", latex`从 $(0,0)$ 到 $(6,4)$ 的每条路径必先使 $x-y$ 从 $0$ 变为 $2$，于是有首次到达 $x=y+1$ 的格点。反射该前缀就恢复唯一的违例路径。违例路径数等于 $\binom{10}{4}=210$，合法路径数为 $252-210=42$。`),
    ],
    pitfall: latex`首次碰到 $y=x$ 并没有违例。用于反射的是首次到达 $y=x+1$ 的前缀，并且必须证明反射可逆。`,
  },
  {
    id: "atlas-two-colours", title: "六个顶点间的同色三角形", topic: "counting", area: "组合", difficulty: "挑战",
    statement: "六个顶点之间每对都连一条边，每条边染成红色或蓝色。问至少有多少个三边同色的三角形？证明这个最小值可以达到。",
    method: "按顶点双计数与构造", answer: latex`至少有 $2$ 个同色三角形，此下界可达到。`,
    steps: [
      s("给异色边对计数", latex`在任意一个顶点，设有 $d$ 条红边，则有 $5-d$ 条蓝边。以该顶点为公共端点的异色无序边对恰有 $d(5-d)$ 对。对整数 $d=0,1,2,3,4,5$，该乘积最多为 $6$，故六个顶点合计最多 $36$ 对。`),
      s("把边对的个数换算为三角形个数", latex`每一对相邻的异色边唯一确定一个非同色三角形。每个非同色三角形的颜色分布为两边同色、一边异色，所以恰含两对相邻异色边。非同色三角形至多有 $\frac{36}{2}=18$ 个。在总数 $\binom{6}{3}=20$ 个中，至少 $2$ 个三边同色。`),
      s("构造取到下界的染色", latex`将顶点分成两组，每组三个。组内边全为红，组间边全为蓝。两个组各贡献一个红三角形。任何跨组的三点恰有两点同组，它们构成的一红两蓝三角形为非同色。因此恰好有 $2$ 个同色三角形。`),
    ],
    pitfall: latex`每个非同色三角形贡献两对异色边，所以按顶点求和后要除以 $2$。还需给出能达到下界的具体染色。`,
  },
];

