const mongoose = require('mongoose');

/**
 * AIMaterialIndex — maps an Academix CourseMaterial to the GenQuiz document id
 * (SHA-256 of the PDF bytes) it was indexed as. Avoids re-uploading the same file.
 */
const aiMaterialIndexSchema = new mongoose.Schema({
    material: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseMaterial', required: true, unique: true },
    course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    sourceUrl: { type: String, default: '' },
    genquizDocumentId: { type: String, required: true },
    pageCount: { type: Number, default: 0 },
    topics: [{ type: String }],
}, { timestamps: true });

module.exports = mongoose.model('AIMaterialIndex', aiMaterialIndexSchema);
