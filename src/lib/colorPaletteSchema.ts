// Zod shape of one color swatch (088), shared by the admin and portal routes.

import { z } from 'zod';
import { MAX_NAME } from './colorPalettes';

export const swatchSchema = z.object({
  hex: z.string().regex(/^#?[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/),
  name: z.string().max(MAX_NAME).default(''),
});
