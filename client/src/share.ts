// Compartir un texto (el código de una sala): en Android, el menú de compartir del sistema; en el navegador,
// el de la web si lo hay; si no, se copia al portapapeles.
import { isNativeApp } from './platform';

/** Devuelve qué ha pasado, para avisar al jugador. */
export async function shareText(title: string, text: string): Promise<'compartido' | 'copiado' | 'nada'> {
  try {
    if (isNativeApp()) {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title, text, dialogTitle: title });
      return 'compartido';
    }
    if (navigator.share) {
      await navigator.share({ title, text });
      return 'compartido';
    }
    await navigator.clipboard.writeText(text);
    return 'copiado';
  } catch {
    return 'nada';
  }
}
