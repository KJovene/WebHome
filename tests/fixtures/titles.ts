import type { NewsCategory } from '../../shared/types.js';

/** Real-looking headlines and the tag labels the rules of spec §6/§6.1 must give them (none for negatives). */
export interface TitleCase {
  title: string;
  category: NewsCategory;
  summary?: string;
  feedUrl?: string;
  points?: number;
  tags: string[];
}

export const CERT_ALERTE_URL = 'https://www.cert.ssi.gouv.fr/alerte/feed/';
export const CERT_AVIS_URL = 'https://www.cert.ssi.gouv.fr/avis/feed/';

export const POSITIVES: TitleCase[] = [
  // Cyber
  { category: 'cyber', title: 'Microsoft patche une faille zero-day activement exploitée (CVE-2026-21345)', tags: ['Exploitée', 'CVE-2026-21345'] },
  { category: 'cyber', title: 'Chrome 0-day exploited in the wild, update now', tags: ['Exploitée'] },
  { category: 'cyber', title: 'Ivanti EPMM bugs actively exploited to deploy web shells', tags: ['Exploitée'] },
  { category: 'cyber', title: 'Des vulnérabilités exploitées dans les VPN SonicWall', tags: ['Exploitée'] },
  { category: 'cyber', title: 'Critical RCE in FortiOS SSL-VPN (CVSS 9.8)', tags: ['Critique'] },
  { category: 'cyber', title: 'Cisco fixes RCE bug in IOS XE web UI', tags: ['Critique'] },
  { category: 'cyber', title: 'Remote code execution flaw found in Apache Tomcat', tags: ['Critique'] },
  { category: 'cyber', title: 'Faille dans GitLab : exécution de code à distance possible', tags: ['Critique'] },
  { category: 'cyber', title: 'Une faille critique corrigée dans Veeam Backup', tags: ['Critique'] },
  { category: 'cyber', title: 'Exchange Server flaw rated CVSS: 10.0 gets an emergency fix', tags: ['Critique'] },
  { category: 'cyber', title: 'Patch now: Citrix NetScaler bug has a CVSS v3.1 score of 9.3', tags: ['Critique'] },
  { category: 'cyber', title: 'LockBit ransomware gang claims attack on a Paris hospital', tags: ['Rançongiciel'] },
  { category: 'cyber', title: "Le rançongiciel Qilin revendique l'attaque d'une mairie", tags: ['Rançongiciel'] },
  { category: 'cyber', title: 'Fuite de données chez Free : 19 millions de clients', tags: ['Fuite de données'] },
  { category: 'cyber', title: 'Ticketmaster breach exposes 560 million customer records', tags: ['Fuite de données'] },
  { category: 'cyber', title: '23andMe data breach: hackers stole raw genotype files', tags: ['Fuite de données'] },
  { category: 'cyber', title: 'Windows source code leaked on a hacking forum', tags: ['Fuite de données'] },
  { category: 'cyber', title: 'PoC released for CVE-2026-0042 in OpenSSH', tags: ['CVE-2026-0042'] },
  { category: 'cyber', title: 'Patch now: Citrix NetScaler update', summary: 'The flaw, tracked as CVE-2026-1234, is actively exploited.',
    tags: ['Exploitée', 'CVE-2026-1234'] },
  { category: 'cyber', title: 'Multiples vulnérabilités dans Ivanti Connect Secure (13 décembre 2026)', feedUrl: CERT_ALERTE_URL,
    tags: ['Alerte CERT-FR'] },
  { category: 'cyber', title: 'Vulnérabilité dans le noyau Linux', feedUrl: CERT_AVIS_URL, tags: ['Avis CERT-FR'] },
  // Web
  { category: 'devweb', title: 'Chrome 143 is now available', tags: ['Sortie'] },
  { category: 'devweb', title: 'TypeScript 7.1 est disponible', tags: ['Sortie'] },
  { category: 'devweb', title: 'TypeScript 7.1 is now available', tags: ['Sortie'] },
  { category: 'devweb', title: 'Node.js v26.0.0 : les nouveautés', tags: ['Sortie'] },
  { category: 'devweb', title: 'Mozilla lance Firefox 150 avec un mode lecture repensé', tags: ['Sortie'] },
  { category: 'devweb', title: 'Tailwind CSS v4.2', tags: ['Sortie'] },
  { category: 'devweb', title: 'Astro 6 released', tags: ['Sortie'] },
  { category: 'devweb', title: 'View transitions are now stable in every browser', tags: ['Sortie'] },
  { category: 'devweb', title: 'Show HN: A tiny SQLite browser in 200 lines', points: 312, tags: ['Populaire'] },
  { category: 'devweb', title: 'Why we left the cloud', points: 650, tags: ['Populaire'] },
];

export const NEGATIVES: TitleCase[] = [
  { category: 'devweb', title: 'Critical CSS: how to inline above-the-fold styles', tags: [] },
  { category: 'devweb', title: 'Optimizing the critical rendering path', tags: [] },
  { category: 'devweb', title: 'Web Vitals critical metrics explained', tags: [] },
  { category: 'devweb', title: 'Managing resources in open source', tags: [] },
  { category: 'devweb', title: 'Stable Diffusion 4 lands in the browser', tags: [] },
  { category: 'devweb', title: 'Bonus points for accessibility', tags: [] },
  { category: 'devweb', title: 'A ransomware-proof backup strategy for your side project', summary: 'Zero-day? Data breach? Not here.', tags: [] },
  { category: 'devweb', title: 'Ask HN: What are you working on?', points: 299, tags: [] },
  { category: 'cyber', title: 'Managing resources in open source', tags: [] },
  { category: 'cyber', title: 'Stable Diffusion 4 lands in the browser', tags: [] },
  { category: 'cyber', title: 'Chrome 143 is now available', tags: [] },
  { category: 'cyber', title: 'Lessons from a breach response tabletop exercise', tags: [] },
  { category: 'cyber', title: 'Measuring leakage current in smart meters', tags: [] },
  { category: 'cyber', title: 'Exploitation des journaux Windows pour la détection', tags: [] },
  { category: 'cyber', title: 'Start a 10-day trial of our SOC platform', tags: [] },
  { category: 'cyber', title: 'Why SOURCE maps matter for incident forensics', tags: [] },
];
