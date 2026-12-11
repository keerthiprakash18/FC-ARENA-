import Link from 'next/link';
import { FcIcon } from '@/components/fc/fc-icons';
import styles from './fantasy-home-entry.module.css';

export function FantasyHomeEntry() {
  return (
    <Link href="/fantasy" className={styles.entry}>
      <span className={styles.icon}><FcIcon name="award" size={24} /></span>
      <span className={styles.copy}>
        <strong>Arena Fantasy</strong>
        <span>Build your squad. Compete each round.</span>
      </span>
      <span className={styles.action}>Play Fantasy <span aria-hidden="true">→</span></span>
    </Link>
  );
}
