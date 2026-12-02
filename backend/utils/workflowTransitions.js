export const resolveTransitionConflict = async (res, Model, id, resourceName, formatConflictMessage) => {
  const current = await Model.findOne({ id }).lean();
  if (!current) {
    return res.status(404).json({
      success: false,
      message: `${resourceName} not found`
    });
  }

  return res.status(409).json({
    success: false,
    message: formatConflictMessage(current),
    currentStatus: current.status ?? null,
    currentStage: current.stage ?? null
  });
};
