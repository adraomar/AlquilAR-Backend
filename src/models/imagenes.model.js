
import pool from '../config/db.js';

export const obtenerPorPropiedad = async (idPropiedad) => {
    const [rows] = await pool.execute(
        `SELECT *
         FROM propiedad_imagenes
         WHERE id_propiedad = ?
         ORDER BY es_portada DESC, orden ASC, id_imagen ASC`,
        [idPropiedad]
    );

    return rows;
};

export const obtenerPorId = async (idImagen) => {
    const [rows] = await pool.execute(
        `SELECT *
         FROM propiedad_imagenes
         WHERE id_imagen = ?`,
        [idImagen]
    );

    return rows[0] || null;
};

export const crear = async (datos) => {
    const [result] = await pool.execute(
        `INSERT INTO propiedad_imagenes
         (id_propiedad, ruta_archivo, nombre_original,
          es_portada, orden)
         VALUES (?, ?, ?, ?, ?)`,
        [
            datos.id_propiedad,
            datos.ruta_archivo,
            datos.nombre_original,
            datos.es_portada,
            datos.orden
        ]
    );

    return result.insertId;
};

export const contarPorPropiedad = async (idPropiedad) => {
    const [rows] = await pool.execute(
        `SELECT COUNT(*) AS total
         FROM propiedad_imagenes
         WHERE id_propiedad = ?`,
        [idPropiedad]
    );

    return Number(rows[0].total);
};

export const establecerPortada = async (idPropiedad, idImagen) => {
    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        await connection.execute(
            `UPDATE propiedad_imagenes
             SET es_portada = 0
             WHERE id_propiedad = ?`,
            [idPropiedad]
        );

        await connection.execute(
            `UPDATE propiedad_imagenes
             SET es_portada = 1
             WHERE id_propiedad = ? AND id_imagen = ?`,
            [idPropiedad, idImagen]
        );

        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

export const eliminar = async (idImagen) => {
    const [result] = await pool.execute(
        `DELETE FROM propiedad_imagenes
         WHERE id_imagen = ?`,
        [idImagen]
    );

    return result.affectedRows;
};


export const eliminarMultiples = async (idPropiedad, idsImagenes) => {

    // Validación defensiva
    if (
        !Array.isArray(idsImagenes) ||
        idsImagenes.length === 0 ||
        idsImagenes.length > 10 ||
        idsImagenes.some(
            id => !Number.isSafeInteger(id) || id <= 0
        )
    ) {
        const error = new Error(
            'Los identificadores de imágenes no son válidos'
        );

        error.status = 400;

        throw error;
    }

    const idsUnicos = [...new Set(idsImagenes)];

    const connection = await pool.getConnection();

    try {

        await connection.beginTransaction();

        // 1. Verificar y bloquear la propiedad
        const [propiedades] = await connection.execute(
            `SELECT id_propiedad, estado
             FROM propiedades
             WHERE id_propiedad = ?
             FOR UPDATE`,
            [idPropiedad]
        );

        if (
            propiedades.length === 0 ||
            propiedades[0].estado !== 'activa'
        ) {

            const error = new Error(
                'Propiedad no encontrada o inactiva'
            );

            error.status = 404;

            throw error;
        }

        // 2. Obtener y bloquear las imágenes de la propiedad
        const [imagenesActuales] = await connection.execute(
            `SELECT *
             FROM propiedad_imagenes
             WHERE id_propiedad = ?
             ORDER BY es_portada DESC, orden ASC, id_imagen ASC
             FOR UPDATE`,
            [idPropiedad]
        );

        // 3. Identificar las imágenes que serán eliminadas
        const imagenesAEliminar = imagenesActuales.filter(
            imagen => idsUnicos.includes(
                Number(imagen.id_imagen)
            )
        );

        // 4. Verificar que todas pertenezcan a la propiedad
        if (imagenesAEliminar.length !== idsUnicos.length) {

            const error = new Error(
                'Una o más imágenes no existen o no pertenecen a la propiedad'
            );

            error.status = 404;

            throw error;
        }

        // 5. Generar placeholders para la consulta
        const placeholders = idsUnicos
            .map(() => '?')
            .join(', ');

        // 6. Eliminar las imágenes seleccionadas
        const [resultado] = await connection.execute(
            `DELETE FROM propiedad_imagenes
             WHERE id_propiedad = ?
             AND id_imagen IN (${placeholders})`,
            [idPropiedad, ...idsUnicos]
        );

        if (resultado.affectedRows !== idsUnicos.length) {

            const error = new Error(
                'No se pudieron eliminar todas las imágenes seleccionadas'
            );

            error.status = 409;

            throw error;
        }

        // 7. Obtener las imágenes restantes
        const [imagenesRestantes] = await connection.execute(
            `SELECT *
             FROM propiedad_imagenes
             WHERE id_propiedad = ?
             ORDER BY es_portada DESC, orden ASC, id_imagen ASC`,
            [idPropiedad]
        );

        // 8. Verificar si queda una imagen de portada
        const tienePortada = imagenesRestantes.some(
            imagen => Number(imagen.es_portada) === 1
        );

        // 9. Asignar una nueva portada si corresponde
        if (imagenesRestantes.length > 0 && !tienePortada) {

            const nuevaPortada = imagenesRestantes[0];

            await connection.execute(
                `UPDATE propiedad_imagenes
                 SET es_portada = 1
                 WHERE id_propiedad = ?
                 AND id_imagen = ?`,
                [
                    idPropiedad,
                    nuevaPortada.id_imagen
                ]
            );
        }

        // 10. Obtener la galería definitiva
        const [galeriaActualizada] = await connection.execute(
            `SELECT *
             FROM propiedad_imagenes
             WHERE id_propiedad = ?
             ORDER BY es_portada DESC, orden ASC, id_imagen ASC`,
            [idPropiedad]
        );

        // 11. Confirmar la transacción
        await connection.commit();

        // 12. Devolver el resultado
        return {
            totalEliminadas: resultado.affectedRows,
            imagenesEliminadas: imagenesAEliminar,
            imagenesRestantes: galeriaActualizada
        };

    } catch (error) {

        await connection.rollback();

        throw error;

    } finally {

        connection.release();

    }
};

